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
  /// The card being typed in.
  public var editing: () -> String? = { nil }
  /// Ends that edit with the board as given, as someone else has the card.
  public var blocked: (Board) -> Void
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
    blocked = { model.cancel(to: $0) }
    model.onEdit = { [weak self] in
      self?.changed()
      self?.afterEdit?()
    }
    model.onGestureEnd = { [weak self] in
      guard let self else { return }
      // at once, as what the click that ended an edit takes is dragged over the board as merged
      if waiting != nil { pull() } else { changed() }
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
    guard model.again == nil, model.board != seen else { return false }
    let open = model.inGesture ? editing() : nil, board = open.map(typedInto) ?? model.board
    guard board != seen else { return false }
    let changes = Records.changes(from: open == nil ? unstacked() : seen, to: board, board: id, orders: store.orders(of: id))
    let held = taken().subtracting([editing()].compactMap { $0 })
    let mine = changes.filter { !held.contains($0.key) }
    seen = board
    if !mine.isEmpty {
      store.apply(mine)
      wrote(mine)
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
    restack?(&settled)
    // each place written may put another card out of order
    while !stale.isEmpty {
      var now = shown
      back(&now, stale)
      restack?(&now)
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
    let b = stored(open: open), was = model.gestureStartBoard?.card(open)
    var start = b
    start.cards = b.cards.compactMap { c in c.id != open ? c : was.map { Card(id: open, x: c.x, y: c.y, w: $0.w, text: $0.text, notes: $0.notes, color: $0.color) } }
    restack?(&start)
    model.goOn(from: start, b)
  }

  /// After others' holds changed.
  public func held() {
    if let open = editing(), taken().contains(open) { leave(open) }
  }

  /// Ends the edit of card `open`, what was typed and is not in the card kept in a copy.
  private func leave(_ open: String) {
    flush()
    store.setAside(open)
    blocked(stored())
  }

  /// The store's board, stacked, for the model to show; card `open`, being written, between the cards it is between.
  private func stored(open: String? = nil) -> Board {
    waiting = nil
    let was = raw
    raw = store.board(id)
    var b = raw
    restack?(&b)
    // without `open`'s place, which is written when it differs
    seen = b
    guard let open, let now = raw.card(open) else { return b }
    // where someone else put it, it stays
    if let at = was.card(open), (at.x, at.y) != (now.x, now.y) { return b }
    b.keepPlace(of: open, raw: raw, was: model.board)
    restack?(&b)
    return b
  }
}
