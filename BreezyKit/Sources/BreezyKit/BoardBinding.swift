import Foundation

/// Keeps an open board's model and the store in step. Local edits go into the store field by field,
/// so they never overwrite a field the other device changed. Changes merged from the server come
/// back at once, under a card being written or dragged too, but once any other gesture ends, stacked as this device
/// shows them; the restacked positions stay local, as devices measure text differently and would push each other's
/// layouts forever.
///
/// Two people never type in one card: the edit of a card that someone else took, changed or deleted, as they can while
/// this device is offline or asleep, ends by itself. The card shows theirs, and a copy beside it what was typed here.
public final class BoardBinding {
  public let id: String
  public let model: BoardModel
  public let store: Store
  public var restack: ((inout Board) -> Void)? { didSet { model.restack = restack } }
  /// Items someone else holds: local changes to them are not written, as the holder's are the ones that count.
  public var taken: () -> Set<String> = { [] }
  /// The board as drawn, others' live edits over it.
  public var shown: () -> Board
  /// The card being typed in.
  public var editing: () -> String? = { nil }
  /// Ends that edit with the board as given, as someone else has the card; `kept` when a copy has what was typed.
  public var blocked: (_ board: Board, _ kept: Bool) -> Void
  /// After every change to the model, after the binding's own handling.
  public var afterEdit: (() -> Void)?
  /// After a gesture ends or is cancelled, even when the binding's owner let go of it meanwhile, as a window closed
  /// mid-edit does: the gesture's holds are released from here.
  public var afterGesture: (() -> Void)?
  /// The board as last given to or taken from the store, stacked as shown.
  public private(set) var seen: Board
  /// The store's board after a merge, until the gesture under way ends.
  public private(set) var waiting: Board?
  private var flushing = false
  private let schedule: Schedule
  /// The board as the store had it when last taken from it, but for the places written since.
  private var raw: Board
  /// The cards others had that `stored` last kept where they were here.
  private var kept: [String] = []
  /// Typing in a card made here was written, but not yet the places of the cards around it, which wait for the edit's end.
  private var made = false

  /// `schedule(0, …)` runs on the next turn.
  public init(
    id: String, model: BoardModel, store: Store,
    schedule: @escaping Schedule = { delay, work in
      if delay > 0 {
        afterOnMain(delay, work)
      } else {
        DispatchQueue.main.async { MainActor.assumeIsolated(work) }
      }
    }
  ) {
    self.id = id
    self.model = model
    self.store = store
    self.schedule = schedule
    seen = model.board
    raw = store.board(id)
    blocked = { b, _ in model.cancel(to: b) }
    shown = { model.board }
    model.onEdit = { [weak self] in
      self?.changed()
      self?.afterEdit?()
    }
    model.onBegin = { [weak self] in self?.flush() }
    model.onGestureEnd = { [weak self] in
      guard let self else { return }
      // at once, as what the click that ended an edit takes is dragged over the board as merged
      if waiting != nil { pull() } else { changed() }
      parted()
      schedule(0) { self.afterGesture?() }
    }
  }

  /// After every change to the model: flushes shortly.
  public func changed() {
    guard !flushing else { return }
    flushing = true
    schedule(0.3) { [weak self] in
      self?.flushing = false
      self?.flush()
    }
  }

  /// Writes what changed since the store last saw the board; → whether anything did.
  @discardableResult public func flush() -> Bool {
    // where the cards around go is written once the gesture ends, as others may move them meanwhile
    guard model.again == nil else { return false }
    // the end of an edit changes nothing itself once the typing is written: without `made` the cards above one written
    // last would keep stored places that lie below it
    let around = made && !model.inGesture
    guard around || model.board != seen else { return false }
    let open = model.inGesture ? editing() : nil, board = open.map(typedInto) ?? model.board
    guard around || board != seen else { return false }
    let changes = Records.changes(from: open == nil ? unstacked() : seen, to: board, board: id, orders: store.orders(of: id))
    let held = taken().subtracting([editing()].compactMap { $0 })
    let mine = changes.filter { !held.contains($0.key) }
    seen = board
    if !mine.isEmpty {
      store.apply(mine)
      wrote(mine)
    }
    if !model.inGesture {
      made = false
    } else if let open, !mine.isEmpty, model.gestureStartBoard?.card(open) == nil {
      made = true
    }
    // nor shown, once an edit ends
    if mine.count < changes.count { if open != nil { waiting = store.board(id) } else { pull() } }
    return !mine.isEmpty
  }

  /// Takes the places `changes` wrote into `raw`, as what differs from it was put there by someone else. Only those:
  /// beside a text written, the store may hold a place merged meanwhile.
  private func wrote(_ changes: [String: Change]) {
    let now = store.board(id)
    for case (let id, .fields(let f)) in changes where f["pos"] != nil {
      guard let at = now.card(id) else { continue }
      if let i = raw.cardIndex(id) { (raw.cards[i].x, raw.cards[i].y) = (at.x, at.y) } else { raw.cards.append(at) }
    }
  }

  /// `seen`, but with card `open` as it is now.
  private func typedInto(_ open: String) -> Board {
    var b = seen
    b.cards.removeAll { $0.id == open }
    guard let mine = model.board.card(open) else { return b }
    b.cards.insert(mine, at: min(model.board.cardIndex(open)!, b.cards.count))
    return b
  }

  /// `seen`, but with the stored places of cards, and heights of lanes, that another device would not stack as they show
  /// here once it has this change, so that they are written with it: merges leave stored places that lie on one another,
  /// and a card's new place is not written while someone else has the card.
  private func unstacked() -> Board {
    let shown = model.board
    var was = seen
    func places(_ b: Board) -> [String: [Double]] {
      Dictionary(b.cards.map { ($0.id, [$0.x, $0.y]) } + b.lanes.map { ($0.id, [$0.h]) }, uniquingKeysWith: { a, _ in a })
    }
    let at = places(shown), before = places(was), old = places(raw), stored = places(store.board(id))
    // changed neither here nor by a merge not shown yet
    var stale = Set(at.keys.filter { old[$0] != nil && old[$0] != at[$0] && at[$0] == before[$0] && old[$0] == stored[$0] })
    if stale.isEmpty { return was }
    /// Items `ids` of `b` back as the store has them.
    func back(_ b: inout Board, _ ids: Set<String>) {
      for i in b.cards.indices where ids.contains(b.cards[i].id) {
        let p = old[b.cards[i].id]!
        (b.cards[i].x, b.cards[i].y) = (p[0], p[1])
      }
      for i in b.lanes.indices where ids.contains(b.lanes[i].id) { b.lanes[i].h = old[b.lanes[i].id]![0] }
    }
    var settled = shown
    stack(&settled)
    // each place written may put another card out of order
    while !stale.isEmpty {
      var now = shown
      back(&now, stale)
      stack(&now)
      if now == settled { break }
      let to = places(now), moved = stale.filter { to[$0] != at[$0] }
      let off = moved.isEmpty ? stale : moved
      back(&was, off)
      stale.subtract(off)
    }
    return was
  }

  /// After the store merged changes for this board.
  public func pull() {
    flush()
    guard model.inGesture else { return model.applyRemote(stored()) }
    if model.again != nil { return model.goOn(from: stored()) }
    let theirs = store.board(id)
    waiting = theirs
    guard let open = editing() else { return }
    guard let mine = model.board.card(open), let now = theirs.card(open), mine.text == now.text, mine.notes ?? "" == now.notes ?? "" else {
      return leave(open)
    }
    let was = model.gestureStartBoard?.card(open)
    // as others have it, not grown by what is typed here, for an undo to go back to
    var start = theirs
    start.cards = theirs.cards.compactMap { c in c.id != open ? c : was.map { Card(id: open, x: c.x, y: c.y, w: $0.w, text: $0.text, notes: $0.notes, color: $0.color) } }
    stack(&start)
    let around = start
    keep(open, in: &start, raw: theirs)
    var began = start
    if was == nil {
      // one made here stands there too, empty
      began = theirs
      began.setText(open, "")
      stack(&began)
      keep(open, in: &began, raw: theirs, unsent: true)
    }
    let b = stored(open: open)
    // what is typed here pushes on is written once the gesture ends
    seen = Board(cards: seen.cards.map { $0.id == open ? $0 : around.card($0.id) ?? $0 }, lanes: around.lanes)
    model.goOn(from: start, b, began: began)
  }

  /// After others' holds changed.
  public func held() {
    if let open = editing(), taken().contains(open) { leave(open) }
    // one let go was kept where it was here, not where its holder left it: stacked once more, as the store has it now,
    // which under a gesture waits for its end
    let taken = taken()
    if kept.contains(where: { !taken.contains($0) }) { pull() }
    parted()
  }

  /// Stacks the board again once others finished or dropped what a card made here kept clear of, but under no gesture.
  private func parted() {
    let all = model.beside.ids
    guard !all.isEmpty, !model.inGesture else { return }
    let left = Beside(shown(), over: model.board) { _ in 0 }.ids
    guard !all.isSubset(of: left) else { return }
    model.beside.board.remove(all.subtracting(left))
    pull()
  }

  /// Ends the edit of card `open`, what was typed and is not in the card kept in a copy.
  private func leave(_ open: String) {
    let mine = model.board.card(open)
    flush()
    store.setAside(open)
    let b = stored()
    blocked(b, mine.map { m in !(m.text + (m.notes ?? "")).isEmpty && b.cards.contains { $0.id != open && $0.text == m.text && $0.notes ?? "" == m.notes ?? "" } } ?? false)
  }

  /// The store's board, stacked, for the model to show; card `open`, being written, between the cards it is between.
  private func stored(open: String? = nil) -> Board {
    waiting = nil
    let now = store.board(id)
    var b = now
    stack(&b)
    // a card someone else has stays between the cards it is between here, as on their screen: no place is written for it
    kept = taken().filter { $0 != open }.sorted()
    for held in kept { keep(held, in: &b, raw: now) }
    // without `open`'s place, which is written when it differs
    seen = b
    if let open { keep(open, in: &b, raw: now, unsent: model.gestureStartBoard.map { $0.card(open) == nil } ?? false) }
    raw = now
    return b
  }

  /// Stacks `b`, a card being written in, here or there, staying where it is across though a lane grows over it.
  private func stack(_ b: inout Board) {
    let held = taken(), open = editing(), was = b.cards.filter { $0.id == open || held.contains($0.id) }
    restack?(&b)
    for c in was { if let i = b.cardIndex(c.id) { b.cards[i].x = c.x } }
  }

  /// Puts card `open` between the cards it is between here in `b`, stacked from the store's `raw`.
  private func keep(_ open: String, in b: inout Board, raw now: Board, unsent: Bool = false) {
    guard let at = now.card(open) else { return }
    // where someone else put it, it stays
    if let old = raw.card(open), (old.x, old.y) != (at.x, at.y) { return }
    // written below the others, it may lie past the end the lane has until the edit's
    if let i = b.cardIndex(open), let l = model.board.lanes.first(where: { $0.rect.takes(b.cards[i].rect(height: 0)) }).flatMap({ b.lane($0.id) }),
       b.cards[i].y > l.y + l.h - Metrics.grid {
      b.cards[i].y = l.y + l.h - Metrics.grid
      stack(&b)
    }
    // one made here is below what others were writing then
    var was = model.board
    was.cards += model.beside.board.cards.filter { was.card($0.id) == nil }
    // and where a card another has not finished stands, the live layer tells, until what they pushed of it is pulled
    let theirs = unsent ? [] : shown().cards.filter { $0.id != open && was.card($0.id) == nil }
    b.keepPlace(of: open, raw: now, was: was, unsent: unsent, live: Dictionary(theirs.map { ($0.id, $0.y) }) { a, _ in a })
    stack(&b)
  }
}

/// What a person is told of an end they could not know, in a title and a line, as web/app.ts and web/library.ts say it.
public enum Told {
  public static func editEnded(kept: Bool) -> (title: String, message: String) {
    ("This card was changed on another device", "Your edit has ended." + (kept ? " What you typed is in a copy beside it." : ""))
  }
  public static let boardDeleted = (title: "A board was deleted", message: "What was typed on it meanwhile is on a new board, “\(Store.kept)”.")
}
