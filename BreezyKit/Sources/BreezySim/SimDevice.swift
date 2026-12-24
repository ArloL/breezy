import BreezyKit
import Foundation

/// One Swift device: `Spaces` in its own directory, on the host's virtual clock, with its HTTP, relay sockets and
/// direct channels through the hub, and at most one board open, as the apps run it with `Collab`. Its ids, secrets and
/// nonces come from its seed.
@MainActor final class SimDevice {
  /// A card's height, the same in both languages: 24 + 24 per line of its text, as the apps draw text too short to wrap.
  static func height(_ text: String) -> Double { 24 + 24 * Double(text.utf16.filter { $0 == 10 }.count + 1) }

  let index: Int
  private unowned let host: SimHost
  let directory: URL
  private let random: SplitMix
  private(set) var spaces: Spaces!

  private struct Timer {
    var id: Int
    var due: Double
    var work: @MainActor () -> Void
  }
  private var timers: [Timer] = []
  private var timerCount = 0

  var requests: [Int: Request] = [:]
  var requestCount = 0
  private var sockets: [Int: SimSocket] = [:]
  /// The transport that made each channel, by peer.
  var peers: [String: SimPeer] = [:]
  private var calls: [Int: @MainActor (JSONValue) -> Void] = [:]
  private var callCount = 0

  private let holds = GestureHolds()
  private var collabs: [ObjectIdentifier: Collab] = [:]
  private struct Open {
    var id: String
    var group: Spaces.Group
    var model: BoardModel
    var binding: BoardBinding
    var session: Collab.Session
    var canvas: CanvasCore
  }
  private var open: Open?
  /// Where the press that started the drag under way was.
  private var pressedAt: Point?
  private var visible = true
  /// What ⌘C or ⌘X last took.
  private var clip: Clip?
  /// The card whose front is being written, as the Mac's editor holds it, and its undo step's name.
  private var editing: (id: String, name: String)?

  init(_ index: Int, me: Person, seed: UInt64, directory: URL, host: SimHost) throws {
    self.index = index
    self.host = host
    self.directory = directory
    random = SplitMix(seed)
    try run {
      spaces = try Spaces(
        directory: directory, me: me,
        transport: { [weak self] s, k in
          HTTPTransport(server: s.server ?? "", space: s.space ?? "", token: k.token) { r in
            guard let self else { throw URLError(.cancelled) }
            return try await self.send(r)
          }
        },
        socket: { [unowned self] url in
          let s = SimSocket(sockets.count + 1, url: url, device: self)
          sockets[s.id] = s
          return s
        },
        peerTransport: { [unowned self] in SimPeer(device: self) },
        now: { [unowned self] in now }, uptime: { [unowned host] in host.t }, schedule: { [weak self] delay, work in
          self?.after(delay * 1000, work)
        })
    }
    spaces.flushLocal = { [weak self] in self?.open?.binding.flush() }
    spaces.onChange = { [weak self] _, boards, remote in
      guard let self, let o = open, boards.contains(o.id) else { return }
      if o.group.store.title(of: o.id) == nil { return close() }
      if remote { o.binding.pull() }
    }
    spaces.onLive = { [weak self] g in
      self?.open?.binding.held()
      self?.showLive(g)
    }
    every(1000) { [unowned self] in for g in spaces.spaces { collab(g).tick() } }
    every(5000) { [unowned self] in spaces.syncAll(polling: true) }
  }

  // MARK: clock

  var now: Date { Date(timeIntervalSince1970: (host.t + host.skew[index, default: 0]) / 1000) }

  /// Runs `body` with this device's randomness, which tasks it starts keep.
  func run<T>(_ body: () throws -> T) rethrows -> T {
    try Randomness.$source.withValue(random.bytes, operation: body)
  }

  @discardableResult func after(_ ms: Double, _ work: @escaping @MainActor () -> Void) -> Int {
    timerCount += 1
    timers.append(Timer(id: timerCount, due: host.t + max(0, ms.isFinite ? ms : 0), work: work))
    return timerCount
  }

  func cancelTimer(_ id: Int) { timers.removeAll { $0.id == id } }

  private func every(_ ms: Double, _ work: @escaping @MainActor () -> Void) {
    after(ms) { [weak self] in
      work()
      self?.every(ms, work)
    }
  }

  /// When the earliest timer is due.
  var next: Double? { timers.map(\.due).min() }

  /// Takes the earliest timer due by `t`, the first set among those due at once.
  func due(by t: Double) -> (@MainActor () -> Void)? {
    let key = { (i: Int) in (self.timers[i].due, self.timers[i].id) }
    guard let i = timers.indices.filter({ timers[$0].due <= t }).min(by: { key($0) < key($1) }) else { return nil }
    return timers.remove(at: i).work
  }

  // MARK: hub

  func emit(_ ev: String, _ fields: Fields) {
    host.emit(fields.merging(["ev": .string(ev), "dev": .int(index)]) { a, _ in a })
  }

  func call(_ done: @escaping @MainActor (JSONValue) -> Void) -> Int {
    callCount += 1
    calls[callCount] = done
    return callCount
  }

  func peerDone(_ c: JSONValue) throws {
    calls.removeValue(forKey: try c.int("call"))?(c["value"] ?? .null)
  }

  func socket(_ cmd: String, _ c: JSONValue) throws {
    try sockets[try c.int("sock")]?.heard(cmd, c)
  }

  func peer(_ cmd: String, _ c: JSONValue) throws {
    let id = try c.string("peer")
    try peers[id]?.heard(cmd, id, c)
  }

  // MARK: operations

  func op(_ o: JSONValue) throws -> JSONValue {
    let name = try o.string("op")
    switch name {
    case "newSpace":
      let g = spaces.newSpace(server: try o.string("server"), name: try o.string("name"))
      spaces.syncAll()
      return .object(["invite": try Self.json(g.store.invite)])
    case "join":
      let i = try o.required("invite")
      spaces.join(
        Invite(server: try i.string("server"), space: try i.string("space"), secret: try i.string("secret"), name: i["name"]?.string))
      spaces.syncAll()
    case "createBoard":
      guard let g = spaces.spaces.first else { throw SimError("no space") }
      return .object(["board": .string(g.store.createBoard(title: try o.string("title")))])
    case "open":
      close()
      guard let id = o["board"]?.string else { return .object(["opened": .bool(false)]) }
      return .object(["opened": .bool(openBoard(id))])
    case "show":
      visible = o["visible"]?.bool ?? true
      for g in spaces.spaces { showLive(g) }
      if visible { spaces.retryAll() }
    case "retry": spaces.retryAll(changed: o["changed"]?.bool ?? false)
    case "resync":
      for g in spaces.spaces {
        g.engine.reset()
        Task { await g.engine.sync() }
      }
    default: return try edit(name, o)
    }
    return .null
  }

  /// An operation on the open board; nothing without one.
  private func edit(_ name: String, _ o: JSONValue) throws -> JSONValue {
    guard let open else { return .null }
    let model = open.model
    switch name {
    case "addCard", "addLane":
      let (x, y) = (try o.number("x"), try o.number("y"))
      var id = ""
      let card = name == "addCard"
      model.perform(card ? "New Card" : "New Lane") { id = card ? $0.addCard(x: x, y: y) : $0.addLane(x: x, y: y) }
      return .object(["id": .string(id)])
    case "color":
      let ids = Set(items(model.board.cards.map(\.id), try o.int("n"), try o.int("count")))
      let color = try o.int("color")
      model.perform("Colour") { $0.setColor(ids, color) }
    case "delete":
      let ids = Set(items(model.board.cards.map(\.id), try o.int("n"), try o.int("count")))
      model.perform("Delete") { $0.remove(ids) }
    case "edit":
      // as the Mac's editor: opened unless one is, then typed on at its end key by key; open until something ends it
      if editing == nil {
        guard !model.inGesture, let id = items(model.board.cards.map(\.id), try o.int("n"), 1).first else { break }
        beginEdit(id)
      }
      guard let e = editing, var text = model.board.card(e.id)?.text else { break }
      let heights = open.canvas.heightOf
      for ch in try o.string("text") {
        text.append(ch)
        let tall = Self.height(text)
        model.type(e.id, text, depth: 1, stepped: false) { $0 == e.id ? tall : heights($0) }
      }
    case "done": endEditing()
    case "type":
      let taken = open.group.live?.taken ?? []
      // as the apps, which begin, then hold, and edit nothing someone else holds
      guard !model.inGesture, let id = items(model.board.cards.map(\.id), try o.int("n"), 1).first, !taken.contains(id) else { break }
      model.begin()
      open.session.hold([id])
      edit(model, id, try o.string("text"), back: o["back"]?.bool == true)
      model.end("Edit Card")
    case "newCard":
      // as the app makes one: added and stacked, held, typed into, then finished, which takes an empty one away
      guard !model.inGesture else { break }
      let (x, y) = (try o.number("x"), try o.number("y"))
      model.begin()
      let shown = open.binding.shown()
      model.beside = Beside(shown, over: model.board, heightOf: heights(shown))
      var id = ""
      model.update { b in
        id = b.placeCard(x: x, y: y, heightOf: heights(b), beside: model.beside)
      }
      open.session.hold([id])
      edit(model, id, try o.string("text"), back: false)
      model.end("New Card")
    case "laneTitle", "resize":
      let taken = open.group.live?.taken ?? []
      guard !model.inGesture, let lid = items(model.board.lanes.map(\.id), try o.int("n"), 1).first, !taken.contains(lid),
            let l = model.board.lane(lid) else { break }
      model.begin()
      open.session.hold([lid])
      if name == "laneTitle" {
        let title = try o.string("text")
        model.update { $0.setLaneTitle(lid, title) }
      } else {
        let (dw, dh) = (try o.number("dw"), try o.number("dh"))
        model.update { $0.resizeLane(lid, w: l.w + dw, h: l.h + dh) }
      }
      model.end(name == "laneTitle" ? "Rename Lane" : "Resize Lane")
    case "press":
      // as a mouse does it: the press goes where the item is drawn, and the core decides what it hits
      guard !model.inGesture else { break }
      let b = model.board, canvas = open.canvas
      let (n, count) = (try o.int("n"), try o.int("count"))
      let p: Point
      if o["empty"]?.bool == true {
        guard let s = spot("empty", n, in: open) else { break }
        p = s
      } else if o["lane"]?.bool == true {
        guard let lid = items(b.lanes.map(\.id), n, 1).first, let lane = b.lane(lid) else { break }
        p = Point(x: lane.x + Metrics.grid, y: lane.y + Metrics.grid)
      } else {
        let ids = items(b.cards.map(\.id), n, count)
        guard let first = ids.first.flatMap(b.card) else { break }
        canvas.selection = Set(ids)
        let r = canvas.drawnRect(first)
        p = Point(x: r.x + r.w / 2, y: r.y + r.h / 2)
      }
      pressedAt = p
      canvas.press(at: p)
    case "click":
      guard !model.inGesture, let p = spot(try o.string("target"), try o.int("n"), in: open) else { break }
      open.canvas.press(at: p, shift: o["shift"]?.bool == true)
      open.canvas.release()
    case "drag":
      guard let p = pressedAt else { break }
      open.canvas.dragged(to: Point(x: p.x + (try o.number("dx")), y: p.y + (try o.number("dy"))))
    case "release":
      pressedAt = nil
      open.canvas.release()
    case "cancel":
      // an edit is given up, as a drag is
      if editing != nil { cancelEditing() }
      pressedAt = nil
      open.canvas.cancel()
    case "key":
      // by name, as scenarios give them; ⌘Z and ⇧⌘Z as the Mac's Edit menu has them
      let key = try o.string("key"), shift = o["shift"]?.bool == true
      // the editor has the keys: Esc finishes, and no other reaches the board
      if editing != nil {
        if key == "Escape" { endEditing() }
        break
      }
      if o["meta"]?.bool == true {
        switch key {
        case "c", "x": clip = (key == "c" ? open.canvas.copySelection(board: "") : open.canvas.cutSelection(board: "")) ?? clip
        case "v": if let clip { open.canvas.paste(clip, board: "", centre: Point(x: 600, y: 400)) }
        case "z":
          let u = model.undoManager
          if shift { if u.canRedo { u.redo() } } else if u.canUndo { u.undo() }
        default: throw SimError("no ⌘\(key) on the board here")
        }
        break
      }
      let codes: [String: (UInt16, String)] = [
        " ": (49, " "), "Escape": (53, "\u{1b}"), "Backspace": (51, "\u{7f}"), "1": (18, "1"), "2": (19, "2"), "3": (20, "3"),
        "4": (21, "4"), "5": (23, "5"),
      ]
      guard let (code, chars) = codes[key] else { throw SimError("no key code for \(key)") }
      open.canvas.key(code: code, chars: chars)
    case "text": throw SimError("the Mac's editing is in its app, not in BreezyKit yet")
    case "pointer":
      // the Mac takes a mouse; its view does not move, so screen points are world points
      if o["kind"]?.string == "touch" { throw SimError("the Mac has no touch") }
      let canvas = open.canvas
      let p = Point(x: try o.number("x"), y: try o.number("y"))
      switch try o.string("phase") {
      case "down":
        // as the Mac's view: a press ends an edit, and takes what showed there before
        let seen = canvas.hit(at: p)
        endEditing()
        canvas.press(at: p, on: seen, clickCount: o["clicks"]?.int ?? 1, shift: o["shift"]?.bool == true, option: o["option"]?.bool == true)
      case "move": if canvas.drag == nil { canvas.hover(at: p) } else { canvas.dragged(to: p) }
      case "up": canvas.release()
      case "cancel": canvas.cancel()
      case let phase: throw SimError("unknown phase \(phase)")
      }
    case "cursor": open.group.live?.sendCursor(board: open.id, x: o["x"]?.number, y: o["y"]?.number)
    // the editor's own while it is open, which has nothing of the board's
    case "undo": if editing == nil, model.undoManager.canUndo { model.undoManager.undo() }
    case "redo": if editing == nil, model.undoManager.canRedo { model.undoManager.redo() }
    default: throw SimError("unknown op \(name)")
    }
    return .null
  }

  /// Edits card `id`'s front, as the Mac's `beginEdit`: nothing someone else holds.
  private func beginEdit(_ id: String, name: String = "Edit Card") {
    guard let open, open.model.board.card(id) != nil, !(open.group.live?.taken ?? []).contains(id) else { return }
    open.model.beginTyping()
    editing = (id, name)
    open.session.hold([id])
  }

  /// Ends the edit in progress, if any, as the Mac's `endEditing`.
  private func endEditing() {
    guard let open, let e = editing else { return }
    editing = nil
    open.model.endTyping(e.id, e.name, heightOf: open.canvas.heightOf)
  }

  /// Gives the edit up, putting the board back as it began, or as `to`, as someone else has the card.
  private func cancelEditing(to: Board? = nil) {
    editing = nil
    open?.model.cancel(to: to)
  }

  /// As the Mac's double-click: a card is edited, and off the lanes' headers and corners one is made and edited.
  private func doubleClick(at p: Point) {
    guard let open else { return }
    let model = open.model, canvas = open.canvas
    if let c = canvas.card(at: p) { return beginEdit(c.id) }
    if let l = canvas.lane(at: p), p.y < l.y + Metrics.laneHeader || (p.x > l.x + l.w - 20 && p.y > l.y + l.h - 20) { return }
    model.begin()
    let shown = open.binding.shown()
    model.beside = Beside(shown, over: model.board, heightOf: heights(shown))
    var id = ""
    model.update { id = $0.placeCard(x: p.x, y: p.y, heightOf: canvas.heightOf, beside: model.beside) }
    canvas.selection = [id]
    beginEdit(id, name: "New Card")
  }

  /// A point for `target`, as the web devices find one: the `n`th card's middle, the `n`th lane's header or corner, or the
  /// first of a grid of points from the `n`th on that hits nothing; screen and world are the same here.
  private func spot(_ target: String, _ n: Int, in open: Open) -> Point? {
    let b = open.model.board, canvas = open.canvas
    switch target {
    case "card":
      guard let c = items(b.cards.map(\.id), n, 1).first.flatMap(b.card) else { return nil }
      let r = canvas.drawnRect(c)
      return Point(x: r.x + r.w / 2, y: r.y + r.h / 2)
    case "header", "corner":
      guard let l = items(b.lanes.map(\.id), n, 1).first.flatMap(b.lane) else { return nil }
      return target == "header" ? Point(x: l.x + l.w / 2, y: l.y + 12) : Point(x: l.x + l.w - 6, y: l.y + l.h - 6)
    default:
      for i in 0..<400 {
        let k = (n + i) % 400
        let p = Point(x: Double(k % 20) * 60 + 30, y: Double(k / 20) * 40 + 20)
        if canvas.card(at: p) == nil && canvas.lane(at: p) == nil { return p }
      }
      return nil
    }
  }

  /// `count` of `ids`, at most all, sorted, from the `n`th on, wrapping, so that both languages pick the same.
  private func items(_ ids: [String], _ n: Int, _ count: Int) -> [String] {
    let sorted = ids.sorted()
    guard !sorted.isEmpty else { return [] }
    let start = ((n % sorted.count) + sorted.count) % sorted.count
    return (0..<min(max(count, 0), sorted.count)).map { sorted[(start + $0) % sorted.count] }
  }

  /// Types `text` into card `id`'s front, or its back, in two steps, then finishes as the app does.
  private func edit(_ model: BoardModel, _ id: String, _ text: String, back: Bool) {
    let half = String(decoding: Array(text.utf16.prefix((text.utf16.count + 1) / 2)), as: UTF16.self)
    for t in [half, text] { model.update { back ? $0.setNotes(id, t) : $0.setText(id, t) } }
    model.update { $0.finishEdit(id) }
  }

  private func heights(_ b: Board) -> HeightOf {
    let h = Dictionary(b.cards.map { ($0.id, Self.height($0.text)) }) { a, _ in a }
    return { h[$0] ?? Self.height("") }
  }

  private func openBoard(_ id: String) -> Bool {
    guard let g = spaces.group(of: id) else { return false }
    var b = g.store.board(id)
    b.gravity(heights(b))
    let model = BoardModel(board: b)
    let binding = BoardBinding(id: id, model: model, store: g.store) { [weak self] delay, work in self?.after(delay * 1000, work) }
    // read from a copy, as the Mac measures: stacking asks for heights while the board changes
    var heights = self.heights(model.board)
    // as the Mac's view: only a card whose text or width the model's board has not is measured, the rest as last told
    binding.restack = { [unowned model] b in
      let was = Dictionary(model.board.cards.map { ($0.id, $0) }) { a, _ in a }
      let h = Dictionary(b.cards.map { c in
        (c.id, was[c.id]?.text == c.text && was[c.id]?.w == c.w ? heights(c.id) : Self.height(c.text))
      }) { a, _ in a }
      b.gravity({ h[$0] ?? Self.height("") }, beside: model.beside)
    }
    let session = collab(g).open(id, model: model, binding: binding)
    let canvas = CanvasCore(model: model)
    model.onChange = { [unowned model, unowned self] _ in heights = self.heights(model.board) }
    canvas.heightOf = { heights($0) }
    canvas.taken = { g.live?.taken ?? [] }
    canvas.overlay = { session.overlay() }
    canvas.tallOf = { Self.height($0.text) }
    canvas.hold = { session.hold($0) }
    canvas.editing = { [unowned self] in editing != nil }
    canvas.onDoubleClick = { [unowned self] in doubleClick(at: $0) }
    binding.editing = { [unowned self] in editing?.id }
    binding.blocked = { [unowned self] in cancelEditing(to: $0) }
    open = Open(id: id, group: g, model: model, binding: binding, session: session, canvas: canvas)
    showLive(g)
    // as the apps do on opening a board
    Task { await g.engine.sync() }
    return true
  }

  private func close() {
    guard let o = open else { return }
    endEditing()
    open = nil
    pressedAt = nil
    o.binding.flush()
    o.session.close()
    showLive(o.group)
  }

  private func collab(_ g: Spaces.Group) -> Collab {
    if let c = collabs[ObjectIdentifier(g)] { return c }
    let c = Collab(group: g, holds: holds)
    collabs[ObjectIdentifier(g)] = c
    return c
  }

  /// Connects `g`'s live layer while the app shows, and says which board it shows.
  private func showLive(_ g: Spaces.Group) {
    guard let live = g.live else { return }
    guard visible else { return collab(g).hide() }
    collab(g).show()
    let board = open.flatMap { $0.group === g ? $0.id : nil }
    live.setPresence(board: board, boards: board.map { [$0] } ?? [], selection: [])
  }

  // MARK: state

  func snapshot() -> JSONValue { Snapshot.of(spaces, shown: open.map { ($0.id, $0.model, $0.group.store, $0.binding.restack) }) }

  /// What the open board shows; null without one.
  func scene() throws -> JSONValue {
    guard let open else { return .null }
    return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(open.canvas.scene))
  }

  /// What the open board's core recorded; null without one.
  func flight() throws -> JSONValue {
    guard let open else { return .null }
    return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(open.canvas.flight.recording()))
  }

  private static func json(_ invite: Invite?) throws -> JSONValue {
    guard let i = invite else { throw SimError("not syncing") }
    return .object([
      "server": .string(i.server), "space": .string(i.space), "secret": .string(i.secret), "name": .optional(i.name),
    ])
  }
}

/// SplitMix64, as the hub's rng.ts and the tests have it.
final class SplitMix: @unchecked Sendable {
  private var state: UInt64

  init(_ seed: UInt64) { state = seed }

  func next() -> UInt64 {
    state &+= 0x9E37_79B9_7F4A_7C15
    var z = state
    z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
    z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
    return z ^ (z >> 31)
  }

  /// Little-endian, 8 bytes per draw.
  @Sendable func bytes(_ count: Int) -> Data {
    var d = Data(capacity: count + 8)
    while d.count < count { withUnsafeBytes(of: next().littleEndian) { d.append(contentsOf: $0) } }
    return d.prefix(count)
  }
}
