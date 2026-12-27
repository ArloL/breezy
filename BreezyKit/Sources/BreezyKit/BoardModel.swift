import Foundation

/// One board's undo steps. They act on the model that shows it now, not on the one they were made on, so they outlast a
/// window that goes on to another board or closes (`Spaces.history`).
public final class BoardHistory {
  public let undoManager = UndoManager()
  fileprivate weak var model: BoardModel?

  public init() {
    undoManager.groupsByEvent = false
    undoManager.levelsOfUndo = Metrics.undoLimit
  }

  /// A step taken beside the board, as a name given in the list while the board shows: `value` went from `old` to `new`,
  /// and `set` changes it. Once it is no longer what the step left, as someone else has changed it since, an undo leaves
  /// it, and calls `lost`: it takes back nothing else instead.
  func record(_ name: String, from old: String, to new: String, value: @escaping () -> String?, set: @escaping (String) -> Void, lost: @escaping () -> Void) {
    guard old != new else { return }
    undoManager.beginUndoGrouping()
    undoManager.registerUndo(withTarget: self) { h in
      guard value() == new else { return lost() }
      set(old)
      h.record(name, from: new, to: old, value: value, set: set, lost: lost)
    }
    undoManager.setActionName(name)
    undoManager.endUndoGrouping()
  }
}

/// The board being edited, with undo. A change goes through `perform`, or through a gesture
/// (`begin`, `update`…, `end`) such as a drag or an edit session; either registers one undo
/// step, and only when the board changed. A step undoes field by field, so changes from another device made since stay.
/// Each step leaves the board stacked, whatever made it: `perform`, `end`, undo and redo stack it themselves, as
/// operations that had to remember to left lanes as no other device showed them (#528, #560, #586).
public final class BoardModel {
  public private(set) var board: Board
  public let history: BoardHistory
  public var undoManager: UndoManager { history.undoManager }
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
  /// Stacks a board as this device shows it, set by its CanvasCore and with its BoardBinding's.
  var restack: ((inout Board) -> Void)?
  private var gestureStart: Board?
  /// Makes the gesture under way again on a board others changed, if it can.
  private(set) var again: ((inout Board) -> Void)?
  private var pending = false
  private var views: [() -> View?] = []
  /// The view that last changed the board, or asked for an undo; a gesture under way is its own.
  private weak var actor: View?
  /// Where everything stood after each number of stretches typed into the open side, since others last changed any of it;
  /// for those before, `began`, as if nothing had been typed.
  private var layouts: [Int: Layout] = [:]
  private var began: Layout?

  public init(board: Board = Board(), history: BoardHistory = BoardHistory()) {
    self.board = board
    self.history = history
    history.model = self
  }

  /// One window's view of the board (`CanvasCore`). Each hears of every change, but one person does one thing at a time: a
  /// view that goes on to change the board finishes what another has under way (`act`).
  public final class View {
    /// After every change, with the board before it, before the binding hears.
    public var onChange: ((Board) -> Void)?
    /// After an undo or redo asked for here, with the board before it.
    public var onStep: ((Board) -> Void)?
    /// Ends the gesture under way here as its person would: what is typed stays, what is dragged is let go.
    public var finish: (() -> Void)?
    /// The step that would make, if any.
    public var step: (() -> String?)?
    /// What another view's pointer holds moved, or was let go, with the board as it was.
    public var onGrip: (() -> Void)?
    var grip = Grip()
    var raised: Set<String> = []
  }

  func add(_ view: View) {
    views.removeAll { $0() == nil }
    views.append { [weak view] in view }
  }

  /// `view` changes the board now, or steps back.
  public func act(_ view: View) {
    if elsewhere(view) { actor?.finish?() }
    actor = view
  }

  /// Whether a gesture is under way in another view than `view`.
  public func elsewhere(_ view: View) -> Bool { inGesture && actor != nil && actor !== view }

  /// The step an undo asked for in `view` would first make of what goes on in another, then take back.
  public func unfinished(besides view: View) -> String? { elsewhere(view) ? actor?.step?() : nil }

  /// The view whose gesture is under way.
  public var acting: View? { inGesture ? actor : nil }

  /// Tells all views but `view` that what its pointer holds moved.
  func gripped(_ view: View) { for v in views { if let v = v(), v !== view { v.onGrip?() } } }

  private func changed(_ before: Board) {
    onChange?(before)
    for v in views { v()?.onChange?(before) }
  }

  public var inGesture: Bool { gestureStart != nil }
  /// How many gestures began: tells one from the next where no edit came between them.
  public private(set) var begun = 0
  /// The board as the gesture under way began on it, or as others left it since.
  var start: Board? { gestureStart }

  /// The last step `perform` made, while nothing has changed the board since.
  private var last: Step?

  /// The board before and after a step.
  private final class Step {
    let before: Board
    var after: Board

    init(before: Board, after: Board) { (self.before, self.after) = (before, after) }
  }

  /// `again` adds to the step before, if that was the last thing done to the board.
  public func perform(_ name: String, again: Bool = false, _ change: (inout Board) -> Void) {
    let last = last
    let before = board
    // a copy, set once stacked: a view takes a card the model's board holds as measured
    var b = board
    change(&b)
    // within a gesture, its end does
    if b != before && !inGesture { restack?(&b) }
    guard b != before else { return }
    board = b
    notify(before)
    if again, let last, last.after == before, undoManager.canUndo {
      last.after = board
      self.last = last
    } else {
      record(before, name)
    }
  }

  public func begin(again: ((inout Board) -> Void)? = nil) {
    guard gestureStart == nil else { return }
    begun += 1
    onBegin?()
    gestureStart = board
    self.again = again
  }

  /// Others' changes during a gesture: it goes on as one begun on `start`, with the board as `now`, made again if it can.
  /// Typing is then taken back to where all stands in `began`.
  func goOn(from start: Board, _ now: Board? = nil, began: Board? = nil) {
    let before = board
    gestureStart = start
    (layouts, self.began) = ([:], (began ?? start).layout())
    board = now ?? start
    if let again {
      // measured before the drag makes room by it
      changed(before)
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

  /// Begins the typing in one side of a card, in the gesture under way if there is one.
  public func beginTyping() {
    begin()
    (layouts, began) = ([:], board.layout())
  }

  /// Card `id`'s front reads `text`, `depth` stretches of typing. Lanes only grow as one types; typing `stepped` back or on
  /// puts everything where it stood then.
  public func type(_ id: String, _ text: String, depth: Int, stepped: Bool, heightOf: HeightOf) {
    update {
      $0.setText(id, text)
      $0.gravity(heightOf, beside: beside, base: stepped ? layouts[depth] ?? began : nil)
    }
    layouts[depth] = board.layout()
  }

  /// Ends the edit of card `id` in a step named `name`.
  public func endTyping(_ id: String, _ name: String, heightOf: HeightOf) {
    update { $0.finishEdit(id) }
    // a front that ends as it began has moved nothing
    if let start = gestureStart, start.card(id)?.text == board.card(id)?.text {
      update { $0.gravity(heightOf, beside: beside, base: start.layout()) }
    }
    end(name)
  }

  public func end(_ name: String) {
    guard let start = gestureStart else { return }
    // a click changed nothing, and stacks nothing (#558)
    if board != start {
      let b = stacked()
      update { $0 = b }
    }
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
    last = nil
    changed(before)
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

  /// The board stacked, from a copy: a view measures against the model's board as it stacks.
  private func stacked() -> Board {
    var b = board
    restack?(&b)
    return b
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
    let step = Step(before: before, after: board)
    undoManager.beginUndoGrouping()
    undoManager.registerUndo(withTarget: history) { $0.model?.restore(from: step.after, to: step.before, name) }
    undoManager.setActionName(name)
    undoManager.endUndoGrouping()
    last = step
  }

  /// Takes the board from `from` to `to` field by field, leaving what changed since alone;
  /// a gesture in progress is dropped.
  private func restore(from: Board, to: Board, _ name: String) {
    let now = board
    let settled = gestureStart ?? now, ended = inGesture
    cancelGesture()
    var b = Board.stepBack(from: from, to: to, now: settled)
    // others' changes since may leave gaps; with none, the board is as it was, but for what another has not finished
    // since, which it was not stacked around then
    if settled != from || !beside.ids.isEmpty { restack?(&b) }
    // back again to what shows now, others' cards in their order
    undoManager.registerUndo(withTarget: history) { [b] in $0.model?.restore(from: b, to: settled, name) }
    undoManager.setActionName(name)
    board = b
    notify(now)
    if ended { onGestureEnd?() }
    (actor ?? views.lazy.compactMap { $0() }.first)?.onStep?(now)
  }
}
