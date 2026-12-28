import Foundation

public struct StoredRecord: Codable, Equatable, Sendable {
  /// As last pulled or pushed; nil until the server has it.
  public var base: Record?
  public var version: Int
  /// As this device has it.
  public var current: Record
  /// While a resync runs, the version from before it, to tell a backup newer than this device from an older one.
  public var prior: Int?
  /// What pushes sent since the server's last answer for it, which may have been lost: a refusal or pull that brings one
  /// back means the server took it.
  public var sent: [Record]?
  public var pending: Bool { current != base }
}

/// A record from a newer Breezy, kept to be read once this one is updated.
public struct Held: Codable, Equatable, Sendable {
  public var version: Int
  public var blob: String
}

/// A side of a card, "text" or "notes", as it was looked at.
public struct Look: Codable, Hashable, Sendable {
  public var id: String
  public var side: String
  public var text: String

  public init(id: String, side: String, text: String) { (self.id, self.side, self.text) = (id, side, text) }

  /// The side of `card` that shows, but for spaces at the end, which make no other text.
  public init(_ card: Card, back: Bool) {
    self.init(id: card.id, side: back ? "notes" : "text", text: Merge.ended((back ? card.notes : card.text).map(JSONValue.string)))
  }
}

/// Everything a device keeps of its space.
public struct SpaceState: Codable, Equatable, Sendable {
  public var server: String?
  public var space: String?
  public var secret: String?
  public var cursor = 0
  public var records: [String: StoredRecord] = [:]
  public var held: [String: Held] = [:]
  public var unreadable = 0
  /// The server's name for this copy of the space; a database restored from a backup gets a new one.
  public var epoch: String?
  /// Pulling everything again after the epoch changed.
  public var resync = false
  /// The name the invite gave, until the space's name record arrives.
  public var invitedName: String?
  /// The relay the server last named, so that the live layer can connect before the first sync.
  public var relay: String?
  /// The cards and boards the other person added since, not yet seen on this device.
  public var unseen: Set<String> = []
  /// The cards here before of which the other person changed a side since: what this device had there, by "text" and "notes".
  public var changed: [String: [String: String]] = [:]
  /// Until the first pull of a space just joined is through: what it brings was there before.
  public var first = false

  public init() {}

  public var invite: Invite? {
    guard let server, let space, let secret else { return nil }
    return Invite(server: server, space: space, secret: secret)
  }
}

extension SpaceState {
  /// Files from before `epoch` and `resync` read as not resyncing, those from before `unseen` and `changed` as with nothing
  /// new.
  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    server = try c.decodeIfPresent(String.self, forKey: .server)
    space = try c.decodeIfPresent(String.self, forKey: .space)
    secret = try c.decodeIfPresent(String.self, forKey: .secret)
    cursor = try c.decode(Int.self, forKey: .cursor)
    records = try c.decode([String: StoredRecord].self, forKey: .records)
    held = try c.decode([String: Held].self, forKey: .held)
    unreadable = try c.decode(Int.self, forKey: .unreadable)
    epoch = try c.decodeIfPresent(String.self, forKey: .epoch)
    resync = try c.decodeIfPresent(Bool.self, forKey: .resync) ?? false
    invitedName = try c.decodeIfPresent(String.self, forKey: .invitedName)
    relay = try c.decodeIfPresent(String.self, forKey: .relay)
    unseen = try c.decodeIfPresent(Set<String>.self, forKey: .unseen) ?? []
    changed = try c.decodeIfPresent([String: [String: String]].self, forKey: .changed) ?? [:]
    first = try c.decodeIfPresent(Bool.self, forKey: .first) ?? false
  }
}

public struct Incoming: Equatable, Sendable {
  public var id: String
  public var version: Int
  public var record: Record
  /// As a restored backup has it; see `Pulled.stale`.
  public var stale = false

  public init(id: String, version: Int, record: Record, stale: Bool = false) {
    (self.id, self.version, self.record, self.stale) = (id, version, record, stale)
  }
}

/// The boards of one space as this device has them. Local edits come through `apply` and the
/// board methods; the server's records through `merge` and `accepted`.
public final class Store {
  public private(set) var state: SpaceState
  /// How many versions of a record sent and not yet answered are kept: the server may have taken any one of them, its
  /// answer lost, and refuses the next with it. At a try every 10 s, a card edited before each, about a quarter of an hour.
  private static let sentKept = 100
  /// After a change to what boards show, with the boards concerned and whether it came from the server.
  public var onChange: ((_ boards: Set<String>, _ remote: Bool) -> Void)?
  /// After any change, for saving.
  public var onDirty: (() -> Void)?
  /// Whether card `id` is being typed in and held here: a `merge` puts what others typed into it unawares beside it.
  var keeps: (_ id: String) -> Bool = { _ in false }
  /// This device's name, for `by`; "" for none.
  var maker: () -> String = { "" }
  /// The records whose version the server took from this device, until it tells of another: of a card made while cut
  /// off, the pull that follows its push may tell that its board was deleted before.
  private var own: Set<String> = []
  /// The cursor at which a pull last reached the server's end. A push is taken whole, so by then a deleted board's
  /// marker at or below it has come with the marker of every card its deleter knew of.
  private var whole = 0
  /// What the server last had of a card kept here though deleted there, by id: what was typed into it differs from that.
  private var held: [String: Record] = [:]
  /// What was deleted since this app started, as it was here before: where two delete a card at once, the names in the
  /// marker are those of the other's texts, not of what an undo here brings back.
  private var buried: [String: Record] = [:]

  public init(state: SpaceState = SpaceState()) { self.state = state }

  public var boards: [(id: String, title: String)] {
    state.records.compactMap { id, s in
      s.current.kind == "board" && !s.current.deleted ? (id, s.current["title"]?.string ?? "") : nil
    }.sorted { $0.title == $1.title ? $0.id < $1.id : $0.title.localizedStandardCompare($1.title) == .orderedAscending }
  }

  /// The space's name: its name record's, else the invite's; nil without either or when not syncing.
  public var name: String? {
    guard let space = state.space else { return nil }
    if let r = state.records[space]?.current, r.kind == "space", let n = r["name"]?.string { return n }
    return state.invitedName
  }

  public func rename(_ name: String) {
    guard let space = state.space else { return }
    apply([space: .fields(Records.space(name: name).fields)])
  }

  /// The invite to this space, named as it is now.
  public var invite: Invite? {
    guard var i = state.invite else { return nil }
    i.name = name
    return i
  }

  public func title(of id: String) -> String? {
    guard let r = state.records[id]?.current, r.kind == "board", !r.deleted else { return nil }
    return r["title"]?.string ?? ""
  }

  public func board(_ id: String) -> Board { Records.board(id, from: state.records.mapValues(\.current)) }

  @discardableResult
  public func createBoard(title: String, contents: Board = Board()) -> String {
    let id = newID()
    var changes = Records.changes(from: Board(), to: contents, board: id, orders: [:])
    changes[id] = .fields(Records.board(title: title).fields)
    apply(changes)
    return id
  }

  public func renameBoard(_ id: String, _ title: String) { apply([id: .fields(["title": .string(title)])]) }

  public func deleteBoard(_ id: String) {
    var changes: [String: Change] = [id: .deleted("board")]
    for (rid, s) in state.records where s.current.board == id && !s.current.deleted { changes[rid] = .deleted(s.current.kind ?? "card") }
    apply(changes)
  }

  /// This device's name for what it writes in a space; nil without one.
  private var mine: String? {
    let name = state.space == nil ? "" : maker().trimmingCharacters(in: .whitespacesAndNewlines)
    return name.isEmpty ? nil : name
  }

  /// `record`, new here: a space's card or board is by this device, whoever made or wrote what it is a copy of.
  private func made(_ record: Record) -> Record {
    var r = record
    r["by"] = record.kind == "card" || record.kind == "board" ? mine.map(JSONValue.string) : nil
    (r["textBy"], r["notesBy"]) = (nil, nil)
    return r
  }

  /// Local edits. A deleted record comes back only whole, as an undo writes it; partial fields for an unknown record,
  /// and new records on a deleted board, are dropped.
  public func apply(_ changes: [String: Change]) {
    var boards = Set<String>()
    for (id, change) in changes {
      switch change {
      case .deleted(let kind):
        guard var s = state.records[id], !s.current.deleted else { continue }
        boards.insert(s.current.board ?? id)
        buried[id] = s.current
        s.current = Record.marker(kind).by(as: s.current)
        state.records[id] = s
        state.unseen.remove(id)
        state.changed[id] = nil
      case .fields(let f):
        if var s = state.records[id] {
          if s.current.deleted {
            // a whole record, as undoing a delete writes, brings it back; a field edit, as to a card deleted elsewhere, does not
            guard f["kind"] != nil, !(f["board"]?.string.flatMap { state.records[$0]?.current.deleted } ?? false) else { continue }
            s.current = Record(f).by(as: s.current).named(base: s.base, was: buried[id] ?? s.current, mine: mine)
            state.records[id] = s
            boards.insert(f["board"]?.string ?? id)
            continue
          }
          s.current = Record(s.current.fields.merging(f) { _, new in new }).named(base: s.base, was: s.current, mine: mine)
          state.records[id] = s
          track(id)
          boards.insert(s.current.board ?? id)
        } else {
          guard f["kind"] != nil, !(f["board"]?.string.flatMap { state.records[$0]?.current.deleted } ?? false) else { continue }
          state.records[id] = StoredRecord(base: nil, version: 0, current: made(Record(f)))
          boards.insert(f["board"]?.string ?? id)
        }
      }
    }
    guard !boards.isEmpty else { return }
    onDirty?()
    onChange?(boards, false)
  }

  public func orders(of board: String) -> [String: String] {
    var out: [String: String] = [:]
    for (id, s) in state.records where s.current.kind == "card" && !s.current.deleted && s.current.board == board {
      if let o = s.current["order"]?.string { out[id] = o }
    }
    return out
  }

  public var pending: [(id: String, base: Int, record: Record)] {
    state.records.compactMap { id, s in s.pending ? (id, s.version, s.current) : nil }.sorted { $0.id < $1.id }
  }

  /// `records` are about to be pushed.
  public func sending(_ records: [String: Record]) {
    for (id, record) in records {
      guard var s = state.records[id], !(s.sent ?? []).contains(record) else { continue }
      s.sent = Array(((s.sent ?? []) + [record]).suffix(Self.sentKept))
      state.records[id] = s
    }
    onDirty?()
  }

  /// The server took `record` as `version`; edits made since it was sent stay pending.
  public func accepted(_ id: String, version: Int, record: Record) {
    guard var s = state.records[id] else { return }
    s.base = record
    s.version = version
    s.sent = nil
    // put back meanwhile to what the server had, a text is this device's again, now that the server has another
    if !s.current.deleted, !record.deleted { s.current = s.current.named(base: record, was: nil, mine: mine) }
    state.records[id] = s
    own.insert(id)
    onDirty?()
  }

  /// Puts card `id` back as the server has it, as someone else has it now; what was typed into it here goes to a copy
  /// beside it, as a merge's.
  func setAside(_ id: String) {
    guard var s = state.records[id], let base = s.base, Merge.textChanged(s.current, base) else { return }
    let mine = s.current
    s.current = base
    s.sent = nil
    state.records[id] = s
    if let copy = Merge.copy(of: mine) { add(copy, of: id) }
    onDirty?()
    onChange?(Set([mine.board].compactMap { $0 }), false)
  }

  /// Adds `copy`, of what was typed into card `id`, by where the cards are now.
  private func add(_ copy: Record, of id: String) {
    let at = newID()
    state.records[at] = StoredRecord(base: nil, version: 0, current: made(copy))
    guard let b = copy.board.map(board), let c = b.card(at) else { return }
    let p = b.copySpot(of: id, c)
    state.records[at]!.current["pos"] = Records.pair(p.x, p.y)
  }

  /// The title of a board made for what a deleted one left behind.
  public static let kept = "Kept from a deleted board"

  /// The cards typed into here that board `board`, deleted on another device, left behind, as a merge keeps what was
  /// typed and nothing shows it: they go to a new board; → its id, or nil when there are none. So do cards with text
  /// that the server took from this device and the board's deleter did not know of, which no device shows either: taken
  /// after the board's end, or still there once a pull has reached the server's end past it.
  @discardableResult
  public func rescue(_ board: String) -> String? {
    guard let gone = state.records[board], gone.current.deleted else { return nil }
    let left = state.records.filter { id, s in
      guard s.current.kind == "card", !s.current.deleted, s.current.board == board else { return false }
      return Merge.textChanged(s.current, held[id] ?? s.base ?? Record([:])) || (own.contains(id) && (s.version > gone.version || gone.version <= whole) && Merge.copy(of: s.current) != nil)
    }
    if left.isEmpty { return nil }
    let id = newID()
    state.records[id] = StoredRecord(base: nil, version: 0, current: made(Records.board(title: Self.kept)))
    for card in left.keys {
      state.records[card]?.current["board"] = .string(id)
      held[card] = nil
    }
    onDirty?()
    onChange?([id], false)
    return id
  }

  /// A pull reached the server's end: the deleted boards that may now be seen to have left a card of this device's
  /// behind are told of again, for `rescue`.
  public func caughtUp() {
    whole = state.cursor
    if state.first {
      state.first = false
      onDirty?()
    }
    var boards = Set<String>()
    for id in own {
      guard let r = state.records[id]?.current, r.kind == "card", !r.deleted, let b = r.board,
            state.records[b]?.current.deleted == true, Merge.copy(of: r) != nil else { continue }
      boards.insert(b)
    }
    if !boards.isEmpty { onChange?(boards, true) }
  }

  /// Whether the server's `record` is one this device sent and has not seen taken, as after a lost answer.
  public func wasSent(_ id: String, _ record: Record) -> Bool { state.records[id]?.sent?.contains(record) == true }

  /// Records from the server, merged three ways into those with local changes. While resyncing, a
  /// stale record this device has seen at least as new becomes its base, so that what the device has
  /// since is pushed.
  public func merge(_ items: [Incoming]) {
    guard !items.isEmpty else { return }
    var boards = Set<String>(), copies: [(String, Record)] = []
    for item in items {
      let old = state.records[item.id]
      if let old, state.resync, item.stale, item.version <= old.prior ?? 0 {
        state.records[item.id] = StoredRecord(base: item.record, version: item.version, current: old.current)
        continue
      }
      if let old, item.version <= old.version { continue }
      if wasSent(item.id, item.record) {
        accepted(item.id, version: item.version, record: item.record)
        continue
      }
      var current = item.record
      let kept = keeps(item.id) && (item.record.deleted || Merge.textChanged(item.record, old?.base ?? Record([:])))
      if let old, kept || old.pending {
        let m = kept ? MergeResult(record: item.record.deleted ? old.current : old.current.named(base: item.record, was: nil, mine: mine), copy: Merge.copy(of: item.record)) : Merge.record(base: old.base, local: old.current, incoming: item.record)
        current = m.record
        if kept, item.record.deleted, held[item.id] == nil { held[item.id] = old.base ?? Record([:]) }
        if let copy = m.copy { copies.append((item.id, copy)) }
      }
      boards.formUnion([old?.current.board, current.board, item.record.board].compactMap { $0 })
      if item.record.kind == "board" || item.record.kind == "space" { boards.insert(item.id) }
      state.records[item.id] = StoredRecord(base: item.record, version: item.version, current: current)
      own.remove(item.id)
      if current.deleted, let old, !old.current.deleted { buried[item.id] = old.current }
      if current.deleted {
        state.unseen.remove(item.id)
      } else if old == nil, !state.first, byOther(current) {
        state.unseen.insert(item.id)
      }
      track(item.id, was: state.first ? nil : old?.current)
    }
    for (id, copy) in copies { add(copy, of: id) }
    onDirty?()
    if !boards.isEmpty { onChange?(boards, true) }
  }

  /// Whether `r` is a card or board someone else made: one without a maker's name is from before it was kept.
  private func byOther(_ r: Record) -> Bool {
    (r.kind == "card" || r.kind == "board") && other(r["by"])
  }

  /// Whether `name` is someone else's.
  private func other(_ name: JSONValue?) -> Bool {
    guard let by = name?.string else { return false }
    let plain = { (name: String) in name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    return !plain(by).isEmpty && plain(by) != plain(maker())
  }

  /// Card `id` is another than before: of a side the other changed, `changed` keeps what it `was` here, unless it has that
  /// from an earlier change; and lets go what is as it was, or this person's own by now.
  private func track(_ id: String, was: Record? = nil) {
    let r = state.records[id]!.current
    var had = state.changed[id] ?? [:]
    if let was, r.kind == "card", !was.deleted, !state.unseen.contains(id) {
      for k in Merge.texts where had[k] == nil { had[k] = Merge.ended(was[k]) }
    }
    had = r.deleted ? [:] : had.filter { rewritten(r, $0, had: $1) }
    state.changed[id] = had.isEmpty ? nil : had
  }

  /// Whether the other wrote side `k` of `r`, where this device `had` another text.
  private func rewritten(_ r: Record, _ k: String, had: String) -> Bool {
    !Merge.sameText(.string(had), r[k]) && other(r[k + "By"])
  }

  /// The sides of card `id` that show as changed: none of a new card, or on a new board.
  public func changedSides(of id: String) -> [String] {
    guard let had = state.changed[id], let r = state.records[id]?.current, !state.unseen.contains(id),
          let board = r.board, !state.unseen.contains(board), title(of: board) != nil else { return [] }
    return Merge.texts.filter { k in had[k].map { rewritten(r, k, had: $0) } ?? false }
  }

  /// Whether the side `look` saw has that text still.
  public func stands(_ look: Look) -> Bool { Merge.sameText(.string(look.text), state.records[look.id]?.current[look.side]) }

  /// These sides were seen here: one that has another text by now was not.
  public func looked(_ looks: some Sequence<Look>) {
    var any = false
    for l in looks {
      guard var had = state.changed[l.id], had[l.side] != nil, stands(l) else { continue }
      any = true
      had[l.side] = nil
      state.changed[l.id] = had.isEmpty ? nil : had
    }
    if any { onDirty?() }
  }

  /// Whether board or card `id` shows as new: on a board that is new itself, no card does.
  public func isNew(_ id: String) -> Bool {
    guard state.unseen.contains(id), let r = state.records[id]?.current else { return false }
    if r.kind == "board" { return title(of: id) != nil }
    return r.board.map { !state.unseen.contains($0) && title(of: $0) != nil } ?? false
  }

  /// The cards on `board` that show as new.
  public func newCards(on board: String) -> [String] {
    state.unseen.filter { state.records[$0]?.current.board == board && isNew($0) }
  }

  /// The sides on `board` that show as changed, but of cards someone else has: they may be writing on still.
  public func changes(on board: String, held: Set<String> = []) -> [Look] {
    state.changed.keys.filter { state.records[$0]?.current.board == board && !held.contains($0) }.flatMap { id in
      changedSides(of: id).map { Look(id: id, side: $0, text: Merge.ended(state.records[id]?.current[$0])) }
    }
  }

  /// What the list says of `board`: "New" of a new one, else how many cards on it are new or changed, but for those
  /// changed that someone else has; nil with none.
  public func news(on board: String, held: Set<String> = []) -> String? {
    if state.unseen.isEmpty && state.changed.isEmpty { return nil }
    if isNew(board) { return "New" }
    let n = newCards(on: board).count + Set(changes(on: board, held: held).map(\.id)).count
    return n > 0 ? "\(n) new" : nil
  }

  /// These were seen here; a new board, as it is opened, with all cards on it by now.
  public func seen(_ ids: some Sequence<String>) {
    var any = false
    for id in ids where state.unseen.remove(id) != nil {
      any = true
      guard state.records[id]?.current.kind == "board" else { continue }
      state.unseen = state.unseen.filter { state.records[$0]?.current.board != id }
      state.changed = state.changed.filter { state.records[$0.key]?.current.board != id }
    }
    if any { onDirty?() }
  }

  public func advance(to cursor: Int) {
    state.cursor = max(state.cursor, cursor)
    onDirty?()
  }

  /// Takes the server's epoch when none is stored; when it differs from the stored one, as after a
  /// restore from a backup or the loss of the space, starts pulling everything again, as `merge`
  /// and `resynced` describe, and returns true.
  public func note(relay: String?) {
    guard relay != state.relay else { return }
    state.relay = relay
    onDirty?()
  }

  public func note(epoch: String?) -> Bool {
    guard epoch != state.epoch else { return false }
    defer { onDirty?() }
    guard state.epoch != nil else {
      state.epoch = epoch
      return false
    }
    state.epoch = epoch
    state.cursor = 0
    state.resync = true
    state.unreadable = 0
    for (id, r) in state.records {
      state.records[id]!.prior = r.prior ?? r.version
      state.records[id]!.version = 0
    }
    return true
  }

  /// The resync's pull is done; records the server lacks wait to be pushed as new.
  public func resynced() {
    guard state.resync else { return }
    state.resync = false
    for (id, s) in state.records {
      state.records[id]!.prior = nil
      if s.version == 0 { state.records[id]!.base = nil }
    }
    onDirty?()
  }

  public func hold(_ id: String, version: Int, blob: String) {
    state.held[id] = Held(version: version, blob: blob)
    onDirty?()
  }

  public func release(_ id: String) {
    state.held[id] = nil
    onDirty?()
  }

  public func noteUnreadable() {
    state.unreadable += 1
    onDirty?()
  }

  /// This device's boards give way to the space `invite` names.
  public func join(_ invite: Invite) {
    let boards = Set(self.boards.map(\.id))
    state = SpaceState()
    state.server = invite.server
    state.space = invite.space
    state.secret = invite.secret
    state.invitedName = invite.name
    state.first = true
    onDirty?()
    onChange?(boards, true)
  }

  /// A new space on `server` for the boards here; every record waits to be pushed.
  @discardableResult
  public func startSyncing(server: String) -> Invite {
    state.server = server
    state.space = Base64URL.encode(randomBytes(16))
    state.secret = Base64URL.encode(randomBytes(32))
    state.cursor = 0
    state.epoch = nil
    state.resync = false
    state.held = [:]
    state.unreadable = 0
    for id in state.records.keys {
      state.records[id]!.base = nil
      state.records[id]!.version = 0
    }
    onDirty?()
    return state.invite!
  }
}

/// The store on disk: JSON, written atomically off the main thread, readable only by its owner.
public final class StoreFile {
  public let url: URL
  public var onError: ((Error) -> Void)?
  private let queue = DispatchQueue(label: "breezy.store-file")
  private let later: (@escaping () -> Void) -> Void
  private var scheduled = false
  private var removed = false

  /// `later` runs a scheduled save's block half a second on, on the main queue; a test hands in its own clock.
  public init(url: URL, later: @escaping (@escaping () -> Void) -> Void = { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: $0) }) {
    self.url = url
    self.later = later
  }

  public func load() throws -> SpaceState? {
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    return try JSONDecoder().decode(SpaceState.self, from: Data(contentsOf: url))
  }

  /// Saves `state()` half a second from now, once however often it is asked meanwhile.
  public func scheduleSave(_ state: @escaping () -> SpaceState) {
    guard !scheduled, !removed else { return }
    scheduled = true
    later { [weak self] in
      guard let self else { return }
      scheduled = false
      save(state())
    }
  }

  /// With `wait`, returns once this and every earlier save are on disk.
  public func save(_ state: SpaceState, wait: Bool = false) {
    guard !removed else { return }
    let data: Data
    do {
      data = try Self.encode(state)
    } catch {
      onError?(error)
      return
    }
    let url = url
    let write = { [weak self] in
      do {
        try Self.write(data, to: url)
      } catch {
        DispatchQueue.main.async { self?.onError?(error) }
      }
    }
    if wait { queue.sync(execute: write) } else { queue.async(execute: write) }
  }

  /// Writes `state` before returning, after every earlier save; throws when it cannot.
  public func saveNow(_ state: SpaceState) throws {
    let data = try Self.encode(state)
    let url = url
    try queue.sync { try Self.write(data, to: url) }
  }

  /// Deletes the file once earlier saves are done; later saves do nothing.
  public func remove() {
    removed = true
    let url = url
    queue.sync { try? FileManager.default.removeItem(at: url) }
  }

  private static func encode(_ state: SpaceState) throws -> Data {
    let e = JSONEncoder()
    e.outputFormatting = [.sortedKeys]
    return try e.encode(state)
  }

  private static func write(_ data: Data, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: url, options: .atomic)
    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
  }
}
