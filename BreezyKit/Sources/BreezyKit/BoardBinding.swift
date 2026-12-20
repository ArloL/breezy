import Foundation

/// Keeps an open board's model and the store in step. Local edits go into the store field by field,
/// so they never overwrite a field the other device changed. Changes merged from the server come
/// back once no gesture is under way, stacked as this device shows them; the restacked positions
/// stay local, as devices measure text differently and would push each other's layouts forever.
///
/// A card open here whose text or notes another device changed or deleted meanwhile, as while this one was offline
/// or asleep, is not written over: typing goes on in a copy, the merge's own when it made one, and the copy shows once
/// the gesture ends, beside the other device's card.
public final class BoardBinding {
  public let id: String
  public let model: BoardModel
  public let store: Store
  public var restack: ((inout Board) -> Void)?
  /// Items someone else holds: local changes to them are not written, as the holder's are the ones that count.
  public var taken: () -> Set<String> = { [] }
  /// After every change to the model, after the binding's own handling.
  public var afterEdit: (() -> Void)?
  /// After a gesture ends or is cancelled, even when the binding's owner let go of it meanwhile, as a window closed
  /// mid-edit does: the gesture's holds are released from here.
  public var afterGesture: (() -> Void)?
  /// The board as last given to or taken from the store, stacked as shown.
  public private(set) var seen: Board
  /// Cards of the model whose changes go to a copy in the store, by the copy's id, until the next pull.
  public private(set) var diverted: [String: String] = [:]
  private var waiting = false
  private var flushing = false
  private let schedule: Schedule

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
    model.onEdit = { [weak self] in
      self?.changed()
      self?.afterEdit?()
    }
    model.onCancel = { [weak self] in self?.cancelling() }
    model.onGestureEnd = { [weak self] in
      guard let self else { return }
      // after the gesture's undo step is registered, so that the step holds only local changes
      schedule(0) {
        if self.waiting { self.pull() }
        self.afterGesture?()
      }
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
    let held = taken()
    let fresh = divert(held)
    let changes = Records.changes(from: view(seen, skip: fresh), to: view(model.board), board: id, orders: store.orders(of: id))
      .filter { !held.contains($0.key) }
    seen = model.board
    guard !changes.isEmpty else { return false }
    store.apply(changes)
    return true
  }

  /// After the store merged changes for this board.
  public func pull() {
    flush()
    guard !model.inGesture else {
      waiting = true
      return
    }
    waiting = false
    diverted = [:]
    var b = store.board(id)
    restack?(&b)
    seen = b
    model.applyRemote(b)
  }

  /// Before the model puts a cancelled gesture back: what was typed is written, and stays in the copies, while the cards
  /// diverted from go back as they began.
  private func cancelling() {
    flush()
    guard let start = model.gestureStartBoard, !diverted.isEmpty else { return }
    seen.cards = seen.cards.map { c in diverted[c.id] != nil ? start.card(c.id) ?? c : c }
  }

  /// Diverts each card whose text or notes changed here over a store that changed them too since, in the card or in
  /// the copy it goes to, or that someone else holds, `held`; → those with no copy yet. The copies show once the gesture
  /// ends.
  private func divert(_ held: Set<String>) -> Set<String> {
    var fresh = Set<String>()
    let seenCards = Dictionary(seen.cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    var stored: [String: Card]?
    for c in model.board.cards {
      guard let was = seenCards[c.id], textChanged(was, c) else { continue }
      // a copy, once diverted to, can itself be changed or deleted elsewhere
      let target = diverted[c.id] ?? c.id
      let now = stored ?? Dictionary(store.board(id).cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
      stored = now
      if let theirs = now[target], !clashes(was, c, theirs), !held.contains(target) { continue }
      waiting = true
      if let copy = store.copies[target], let kept = now[copy], !textChanged(was, kept) {
        diverted[c.id] = copy
      } else {
        diverted[c.id] = newID()
        fresh.insert(c.id)
      }
    }
    return fresh
  }

  /// `b` with each diverted card as its copy, but those in `skip`, left out so that the copy is written whole.
  private func view(_ b: Board, skip: Set<String> = []) -> Board {
    guard !diverted.isEmpty else { return b }
    var out = b
    out.cards = b.cards.compactMap { c in
      guard let to = diverted[c.id] else { return c }
      guard !skip.contains(c.id) else { return nil }
      var copy = c
      copy.id = to
      copy.x += Merge.copyOffset
      copy.y += Merge.copyOffset
      return copy
    }
    return out
  }
}

private func textChanged(_ a: Card, _ b: Card) -> Bool { a.text != b.text || (a.notes ?? "") != (b.notes ?? "") }

/// Whether `mine` and `theirs` both changed the text or the notes of `was`, each differently.
private func clashes(_ was: Card, _ mine: Card, _ theirs: Card) -> Bool {
  let n = { (c: Card) in c.notes ?? "" }
  return (mine.text != was.text && theirs.text != was.text && theirs.text != mine.text)
    || (n(mine) != n(was) && n(theirs) != n(was) && n(theirs) != n(mine))
}
