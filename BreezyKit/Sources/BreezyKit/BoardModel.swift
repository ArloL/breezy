import Foundation

/// The board being edited, with undo. A change goes through `perform`, or through a gesture
/// (`begin`, `update`…, `end`) such as a drag or an edit session; either registers one undo
/// step, and only when the board changed. A step undoes field by field, so changes from another device made since stay.
public final class BoardModel {
  public private(set) var board: Board
  public let undoManager: UndoManager
  /// What others had not finished when a card was made here: it keeps clear of that until they have.
  public var beside = Beside()
  /// Called after every change, undo and redo included, with the board before it.
  public var onChange: ((Board) -> Void)?
  /// Called with true when a gesture first changes the board, and with false when the gesture
  /// ends or is cancelled: until then the change has no undo step, yet must count as unsaved.
  public var onPending: ((Bool) -> Void)?
  /// Called after every change too, undo, redo and `applyRemote` included: a second listener.
  public var onEdit: (() -> Void)?
  /// Called before a gesture begins, for what is not written yet: others' changes during it bring back the store's board.
  var onBegin: (() -> Void)?
  /// Called once a gesture ended or was cancelled, its undo step registered.
  public var onGestureEnd: (() -> Void)?
  /// Stacks a board as this device shows it, set with its BoardBinding's.
  var restack: ((inout Board) -> Void)?
  private var gestureStart: Board?
  /// Makes the gesture under way again on a board others changed, if it can.
  private(set) var again: ((inout Board) -> Void)?
  private var pending = false

  public init(board: Board = Board(), undoManager: UndoManager = UndoManager()) {
    self.board = board
    self.undoManager = undoManager
    undoManager.groupsByEvent = false
    undoManager.levelsOfUndo = Metrics.undoLimit
  }

  public var inGesture: Bool { gestureStart != nil }

  public func perform(_ name: String, _ change: (inout Board) -> Void) {
    let before = board
    change(&board)
    guard board != before else { return }
    notify(before)
    record(before, name)
  }

  public func begin(again: ((inout Board) -> Void)? = nil) {
    guard gestureStart == nil else { return }
    onBegin?()
    gestureStart = board
    self.again = again
  }

  /// Others' changes during a gesture: it goes on as one begun on `start`, with the board as `now`, made again if it can.
  func goOn(from start: Board, _ now: Board? = nil) {
    let before = board
    gestureStart = start
    board = now ?? start
    if let again {
      // measured before the drag makes room by it
      onChange?(before)
      again(&board)
    }
    if board != before { notify(before) }
  }

  /// A step within a gesture: notifies, but registers no undo.
  public func update(_ change: (inout Board) -> Void) {
    let before = board
    change(&board)
    guard board != before else { return }
    notify(before)
    if gestureStart != nil && !pending {
      pending = true
      onPending?(true)
    }
  }

  public func end(_ name: String) {
    guard let start = gestureStart else { return }
    cancelGesture()
    record(start, name)
    onGestureEnd?()
  }

  /// Ends the gesture without an undo step, putting the board back as it began, or as `to`.
  public func cancel(to: Board? = nil) {
    guard let start = gestureStart else { return }
    let before = board
    board = to ?? start
    cancelGesture()
    if board != before { notify(before) }
    onGestureEnd?()
  }

  /// The board as the gesture under way began, if one is.
  public var gestureStartBoard: Board? { gestureStart }

  /// Puts a board read from disk in place, with an empty history.
  public func replace(_ board: Board) {
    let before = self.board, ended = inGesture
    cancelGesture()
    undoManager.removeAllActions()
    beside = Beside()
    self.board = board
    if board != before { notify(before) }
    if ended { onGestureEnd?() }
  }

  private func notify(_ before: Board) {
    onChange?(before)
    onEdit?()
  }

  /// Puts in changes from another device, without an undo step; the steps already taken still undo
  /// only what they changed. Does nothing during a gesture: the caller waits for it to end.
  public func applyRemote(_ new: Board) {
    guard !inGesture, new != board else { return }
    let before = board
    board = new
    notify(before)
  }

  private func cancelGesture() {
    gestureStart = nil
    again = nil
    if pending {
      pending = false
      onPending?(false)
    }
  }

  private func record(_ before: Board, _ name: String) {
    guard board != before else { return }
    let after = board
    undoManager.beginUndoGrouping()
    undoManager.registerUndo(withTarget: self) { $0.restore(from: after, to: before, name) }
    undoManager.setActionName(name)
    undoManager.endUndoGrouping()
  }

  /// Takes the board from `from` to `to` field by field, leaving what changed since alone;
  /// a gesture in progress is dropped.
  private func restore(from: Board, to: Board, _ name: String) {
    let now = board
    let settled = gestureStart ?? now, ended = inGesture
    cancelGesture()
    var b = Board.stepBack(from: from, to: to, now: settled)
    // others' changes since may leave gaps; with none, the board is as it was
    if settled != from { restack?(&b) }
    // back again to what shows now, others' cards in their order
    undoManager.registerUndo(withTarget: self) { [b] in $0.restore(from: b, to: settled, name) }
    undoManager.setActionName(name)
    board = b
    notify(now)
    if ended { onGestureEnd?() }
  }
}
