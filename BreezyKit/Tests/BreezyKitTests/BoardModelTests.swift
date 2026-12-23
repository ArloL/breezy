import Testing
@testable import BreezyKit

@Test func aNewCardLeftBlankDisappearsWithoutAnUndoStep() {
  let m = BoardModel()
  m.begin()
  var id = ""
  m.update { id = $0.addCard(x: 0, y: 0) }
  m.update { $0.setText(id, "  \n ") }
  m.update { $0.finishEdit(id) }
  m.end("New Card")
  #expect(m.board.cards.isEmpty)
  #expect(!m.undoManager.canUndo)
}

@Test func aNewCardUndoesInOneStep() {
  let m = BoardModel()
  m.begin()
  var id = ""
  m.update { id = $0.addCard(x: 0, y: 0) }
  m.update { $0.setText(id, "Idea\nmore\n\n") }
  m.update { $0.finishEdit(id) }
  m.end("New Card")
  #expect(m.board.card(id)!.text == "Idea\nmore")
  #expect(m.undoManager.undoActionName == "New Card")
  m.undoManager.undo()
  #expect(m.board.cards.isEmpty)
}

@Test func editingWithoutChangesLeavesNoUndoStep() {
  let m = BoardModel(board: board([card("a", 0, 0, "x")]))
  m.begin()
  m.update { $0.finishEdit("a") }
  m.end("Edit Card")
  #expect(!m.undoManager.canUndo)
}

@Test func aNoOpGestureKeepsRedoAvailable() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  m.perform("Colour") { $0.setColor(["a"], 3) }
  m.undoManager.undo()
  m.begin()
  m.end("Move")
  m.undoManager.redo()
  #expect(m.board.card("a")!.color == 3)
}

@Test func editingNotesUndoesInOneStep() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  m.begin()
  m.update { $0.setNotes("a", "x") }
  m.update { $0.setNotes("a", "xy") }
  m.update { $0.finishEdit("a") }
  m.end("Edit Card")
  m.undoManager.undo()
  #expect(m.board.card("a")!.notes == nil)
}

@Test func undoAndRedoRestoreCardsAndLanes() {
  let m = BoardModel()
  var id = ""
  m.perform("New Lane") { $0.addLane(x: 0, y: 0) }
  m.perform("New Card") { id = $0.addCard(x: 0, y: 0) }
  m.undoManager.undo()
  #expect(m.board.card(id) == nil)
  m.undoManager.undo()
  #expect(m.board.lanes.isEmpty)
  m.undoManager.redo()
  m.undoManager.redo()
  #expect(m.board.lanes.count == 1 && m.board.card(id) != nil)
}

@Test func undoHistoryIsCappedAt100Steps() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  for i in 0..<120 { m.perform("Colour") { $0.setColor(["a"], (i % 5) + 1) } }
  var steps = 0
  while m.undoManager.canUndo {
    m.undoManager.undo()
    steps += 1
  }
  #expect(steps == 100)
}

@Test func changesNotifyTheListenerWithThePreviousBoard() {
  let m = BoardModel()
  var olds: [Board] = []
  m.onChange = { olds.append($0) }
  m.perform("New Card") { $0.addCard(x: 0, y: 0) }
  #expect(olds == [Board()])
  m.undoManager.undo()
  #expect(olds.count == 2)
}

@Test func aCancelAndAReplaceNotifyOnlyWhenTheyChangeTheBoard() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  var olds: [Board] = []
  m.onChange = { olds.append($0) }
  m.begin()
  m.cancel()
  m.replace(m.board)
  #expect(olds.isEmpty)
  m.begin()
  m.update { $0.setText("a", "typed") }
  m.cancel()
  #expect(olds.count == 2)
  m.replace(board([card("z", 0, 0)]))
  #expect(olds.last == board([card("a", 0, 0)]))
  #expect(olds.count == 3)
}

@Test func undoDuringGestureCancelsIt() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  m.perform("Colour") { $0.setColor(["a"], 2) }
  m.begin()
  m.update { $0.setText("a", "changed") }
  m.undoManager.undo()
  #expect(m.board == board([card("a", 0, 0)]))
  #expect(!m.inGesture)
  m.end("Edit Card")
  #expect(m.undoManager.canRedo)
}

@Test func replaceClearsTheHistory() {
  let m = BoardModel()
  m.perform("New Card") { $0.addCard(x: 0, y: 0) }
  m.replace(board([card("z", 0, 0)]))
  #expect(m.board.cards.map(\.id) == ["z"])
  #expect(!m.undoManager.canUndo)
}

@Test func aGesturesChangeIsPendingUntilItEnds() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  var log: [Bool] = []
  m.onPending = { log.append($0) }
  m.begin()
  m.end("Move")
  #expect(log.isEmpty)
  m.begin()
  m.update { $0.setText("a", "x") }
  m.update { $0.setText("a", "xy") }
  #expect(log == [true])
  m.end("Edit Card")
  #expect(log == [true, false])
  m.begin()
  m.update { $0.setText("a", "z") }
  m.undoManager.undo()
  #expect(log == [true, false, true, false])
}

@Test func undoLeavesChangesFromAnotherDeviceAlone() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  m.perform("Colour") { $0.setColor(["a"], 3) }
  var remote = m.board
  remote.moveCards([Origin(id: "a", x: 0, y: 0)], dx: 48, dy: 0)
  m.applyRemote(remote)
  m.undoManager.undo()
  #expect(m.board.card("a")!.color == 1)
  #expect(m.board.card("a")!.x == 48)
}

@Test func undoKeepsAFieldTheOtherDeviceChangedSince() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  m.perform("Colour") { $0.setColor(["a"], 3) }
  var remote = m.board
  remote.setColor(["a"], 4)
  m.applyRemote(remote)
  m.undoManager.undo()
  #expect(m.board.card("a")!.color == 4)
}

@Test func redoPutsBackOnlyWhatTheStepChanged() {
  let m = BoardModel(board: board([card("a", 0, 0, "x")]))
  m.perform("Colour") { $0.setColor(["a"], 3) }
  m.undoManager.undo()
  var remote = m.board
  remote.setText("a", "y")
  m.applyRemote(remote)
  m.undoManager.redo()
  #expect(m.board.card("a")!.color == 3 && m.board.card("a")!.text == "y")
}

@Test func undoingANewCardKeepsItWhenTheOtherDeviceTypedInIt() {
  let m = BoardModel()
  var id = ""
  m.perform("New Card") { id = $0.addCard(x: 0, y: 0) }
  var remote = m.board
  remote.setText(id, "theirs")
  m.applyRemote(remote)
  m.undoManager.undo()
  #expect(m.board.card(id)?.text == "theirs")
}

@Test func changesFromAnotherDeviceAddNoUndoStep() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  var remote = m.board
  remote.setColor(["a"], 2)
  var heard = 0
  m.onEdit = { heard += 1 }
  m.applyRemote(remote)
  #expect(m.board == remote)
  #expect(!m.undoManager.canUndo)
  #expect(heard == 1)
}

@Test func changesFromAnotherDeviceWaitForAGesture() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  m.begin()
  m.update { $0.setText("a", "typing") }
  var remote = m.board
  remote.setColor(["a"], 2)
  m.applyRemote(remote)
  #expect(m.board.card("a")!.color == 1)
}

@Test func theEndOfAGestureIsHeard() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  var ended = 0
  m.onGestureEnd = { ended += 1 }
  m.begin()
  m.update { $0.setText("a", "typed") }
  m.end("Edit Card")
  #expect(ended == 1)
}

@Test func cancelPutsTheBoardBackAsTheGestureBegan() {
  let m = BoardModel(board: board([card("a", 0, 0)]))
  var ended = 0
  m.onGestureEnd = { ended += 1 }
  m.begin()
  #expect(m.gestureStartBoard == m.board)
  m.update { $0.setText("a", "typed") }
  m.cancel()
  #expect(m.board.card("a")?.text == "t")
  #expect(!m.inGesture && m.gestureStartBoard == nil)
  #expect(ended == 1)
  #expect(!m.undoManager.canUndo)
}

/// A model with a lane, stacking as a device with cards 48 tall: a card put over the lane's header belongs at 72. It
/// reads the model's board as it stacks, as the Mac's view does to measure only what changed.
private func unstacked() -> BoardModel {
  var b = Board()
  b.addLane(x: 0, y: 0)
  let m = BoardModel(board: b)
  m.restack = { [unowned m] in
    let known = Set(m.board.cards.map(\.id))
    $0.gravity { known.contains($0) ? 48 : 0 }
  }
  return m
}

@Test func aStepEndsStackedThoughTheOperationThatMadeItForgotTo() {
  let m = unstacked()
  m.perform("New Card") { $0.addCard(x: 24, y: 0) }
  #expect(m.board.cards[0].y == 72)
  m.undoManager.undo()
  #expect(m.board.cards.isEmpty && !m.undoManager.canUndo, "the stacking is in the step")

  m.begin()
  m.update { $0.addCard(x: 24, y: 0) }
  #expect(m.board.cards[0].y == 0, "not while the gesture is under way: a held card stays under the pointer")
  var told: [Double] = []
  m.onChange = { [unowned m] _ in told += m.board.cards.map(\.y) }
  m.end("New Card")
  #expect(m.board.cards[0].y == 72 && told == [72])
  m.onChange = nil
  m.undoManager.undo()
  #expect(m.board.cards.isEmpty && !m.undoManager.canUndo)
}

@Test func aPastedCardOfSeveralLinesMakesRoomForAllOfThem() {
  func measured(_ text: String) -> Double { Double(text.split(separator: "\n").count) * 24 + 24 }
  var b = Board()
  b.addLane(x: 0, y: 0)
  b.cards = [card("a", 24, 72, "1\n2\n3\n4\n5"), card("b", 24, 240, "one")]
  let m = BoardModel(board: b)
  // as the Mac's view: heights kept, filled as it is told of a change, and as it stacks only the changed measured
  var heights: [String: Double] = [:]
  let keep = { [unowned m] in heights = Dictionary(uniqueKeysWithValues: m.board.cards.map { ($0.id, measured($0.text)) }) }
  keep()
  m.onChange = { _ in keep() }
  m.restack = { [unowned m] new in
    let was = Dictionary(uniqueKeysWithValues: m.board.cards.map { ($0.id, $0) })
    let h = Dictionary(uniqueKeysWithValues: new.cards.map {
      ($0.id, was[$0.id]?.text == $0.text && was[$0.id]?.w == $0.w ? heights[$0.id] ?? 48 : measured($0.text))
    })
    new.gravity { h[$0] ?? 48 }
  }
  let heightOf: HeightOf = { heights[$0] ?? 48 }
  let clip = m.board.clip(board: "x", ids: ["a"], heightOf: heightOf)!
  var ids: [String] = []
  m.perform("Paste") { ids = $0.paste(clip, board: "x", centre: Point(x: 0, y: 0), heightOf: heightOf) }
  #expect(m.board.card(ids[0])!.y == 240)
  #expect(m.board.card("b")!.y == 408)
}

@Test func whatAnotherDeviceChangedDuringADragIsDrawnAndNothingIsWhenItChangedNothing() {
  let m = BoardModel(board: board([card("a", 0, 0), card("b", 480, 0)]))
  m.begin()
  var drawn: [Board] = []
  m.onChange = { drawn.append($0) }
  m.goOn(from: m.board)
  #expect(drawn.isEmpty)
  var theirs = m.board
  theirs.setText("b", "theirs")
  m.goOn(from: theirs)
  #expect(drawn.count == 1 && m.board.card("b")!.text == "theirs")
}
