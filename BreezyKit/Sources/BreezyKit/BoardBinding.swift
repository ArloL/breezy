import Foundation

/// Keeps an open board's model and the store in step. Local edits go into the store field by field,
/// so they never overwrite a field the other device changed. Changes merged from the server come
/// back once no gesture is under way, stacked as this device shows them; the restacked positions
/// stay local, as devices measure text differently and would push each other's layouts forever.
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
  /// The board as the store had it when last taken from it.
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
      if waiting != nil { pull() }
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
    guard model.board != seen else { return false }
    let changes = Records.changes(from: unstacked(), to: model.board, board: id, orders: store.orders(of: id))
    let held = taken().subtracting([editing()].compactMap { $0 })
    let mine = changes.filter { !held.contains($0.key) }
    seen = model.board
    if !mine.isEmpty { store.apply(mine) }
    // nor shown
    if mine.count < changes.count { pull() }
    return !mine.isEmpty
  }

  /// `seen`, but with the stored places of cards that a lane here no longer stacks, as once it is deleted, so that the
  /// places they show are written: merges leave stored places that lie on one another.
  private func unstacked() -> Board {
    guard seen.lanes != model.board.lanes else { return seen }
    let stored = store.board(id)
    var was = seen, now = model.board
    /// `c` back where the store had it, unless it was moved since.
    func back(_ c: Card) -> Card {
      guard let r = raw.card(c.id), let s = stored.card(c.id), r.x == s.x, r.y == s.y else { return c }
      var c = c
      (c.x, c.y) = (r.x, r.y)
      return c
    }
    now.cards = now.cards.map(back)
    restack?(&now)
    was.cards = was.cards.map { old in
      guard let c = now.card(old.id), let shown = model.board.card(old.id), c.x != shown.x || c.y != shown.y else { return old }
      return back(old)
    }
    return was
  }

  /// After the store merged changes for this board.
  public func pull() {
    flush()
    guard model.inGesture else { return model.applyRemote(stored()) }
    let theirs = store.board(id)
    waiting = theirs
    guard let open = editing() else { return }
    let mine = model.board.card(open), now = theirs.card(open)
    if mine?.text != now?.text || mine?.notes ?? "" != now?.notes ?? "" { leave(open) }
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

  /// The store's board, stacked, for the model to show.
  private func stored() -> Board {
    waiting = nil
    var b = store.board(id)
    restack?(&b)
    seen = b
    raw = store.board(id)
    return b
  }
}
