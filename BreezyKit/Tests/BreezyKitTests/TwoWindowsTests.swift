import Testing
@testable import BreezyKit

/// One board in two windows: a canvas each on one model. `a` writes as the app's canvas does: `finish` ends its edit.
@MainActor private final class Windows {
  let model: BoardModel
  let a: CanvasCore, b: CanvasCore
  var writing: String?

  init(_ contents: Board) {
    model = BoardModel(board: contents)
    (a, b) = (CanvasCore(model: model), CanvasCore(model: model))
    for c in [a, b] { c.heightOf = h48 }
    a.editing = { [unowned self] in writing != nil }
    a.view.finish = { [unowned self] in end() }
    a.view.step = { "Edit Card" }
  }

  func write(_ id: String, _ text: String) {
    if writing == nil {
      model.act(a.view)
      model.beginTyping()
      writing = id
    }
    model.type(id, text, depth: 1, stepped: false, heightOf: h48)
  }

  func end() {
    guard let id = writing else { return a.release() }
    writing = nil
    model.endTyping(id, "Edit Card", heightOf: h48)
  }

  func text(_ id: String) -> String? { model.board.card(id)?.text }
}

private let three = board([card("x", 24, 72, "x"), card("y", 24, 120, "y"), card("z", 600, 0, "z")], [lane("l", 0, 0, 288)])
private let onX = Point(x: 40, y: 80), onZ = Point(x: 620, y: 10), clear = Point(x: 1200, y: 600)

@MainActor @Test func aClickInAnotherWindowLeavesWritingOpenAndSelectsThere() {
  let w = Windows(three)
  var heard = 0
  w.b.view.onChange = { _ in heard += 1 }
  w.a.selection = ["x"]
  w.write("x", "written")
  #expect(heard == 1 && w.b.board.card("x")?.text == "written", "typing shows in the other window")
  for (p, id) in [(onZ, "z"), (onX, "x"), (Point(x: 100, y: 10), "l"), (Point(x: 285, y: 715), "l")] {
    w.b.press(at: p)
    w.b.dragged(to: Point(x: p.x + 2, y: p.y))
    w.b.release()
    #expect(w.writing == "x" && w.model.inGesture && w.b.selection == [id])
  }
  w.b.press(at: clear)
  w.b.dragged(to: Point(x: 590, y: -20))
  #expect(w.b.selection == ["z"], "a box")
  w.b.release()
  #expect(w.writing == "x" && w.a.selection == ["x"])
  w.b.selection = []
  for k in ["1", "\u{7f}"] { w.b.key(code: k == "1" ? 18 : 51, chars: k) }
  #expect(w.writing == "x", "keys with nothing to act on")
  w.end()
  #expect(w.text("x") == "written")
}

@MainActor @Test func aDragInAnotherWindowFinishesTheWritingFirst() {
  let w = Windows(three)
  w.write("x", "written")
  w.b.press(at: onZ)
  w.b.dragged(to: Point(x: onZ.x + 240, y: onZ.y + 48))
  #expect(w.writing == nil && w.model.undoManager.undoActionName == "Edit Card" && w.a.gripped.ids == ["z"])
  #expect(w.a.scene.cards.first { $0.id == "z" }?.held == false, "it is held in the other window only")
  w.b.release()
  #expect(w.model.board.card("z").map { [$0.x, $0.y] } == [840, 48] && w.text("x") == "written")
  #expect(w.a.gripped == Grip() && !w.model.inGesture)
  w.model.undoManager.undo()
  #expect(w.model.board.card("z")?.x == 600 && w.text("x") == "written", "the drag is a step of its own")
  w.model.undoManager.undo()
  #expect(w.model.board == three)
}

@MainActor @Test func lanesAreDraggedAndResizedAfterWritingInAnotherWindow() {
  for (p, name) in [(Point(x: 100, y: 10), "Move Lane"), (Point(x: 285, y: 715), "Resize Lane")] {
    let w = Windows(three)
    w.write("x", "written")
    w.b.press(at: p)
    w.b.dragged(to: Point(x: p.x + 96, y: p.y))
    #expect(w.writing == nil)
    w.b.release()
    #expect(w.model.undoManager.undoActionName == name && w.text("x") == "written")
  }
}

@MainActor @Test func aCardLeftBlankIsGoneUnderTheDragThatEndsIt() {
  let w = Windows(three)
  w.write("z", "")
  w.b.press(at: onZ)
  w.b.dragged(to: Point(x: 700, y: 60))
  w.b.release()
  #expect(w.writing == nil && w.model.board.card("z") == nil && w.b.drag == nil && !w.model.inGesture)
}

@MainActor @Test func aKeyThatChangesTheBoardInAnotherWindowFinishesTheWritingFirst() {
  let clip = board([card("p", 0, 0, "pasted")]).clip(board: "other", ids: ["p"], heightOf: h48)!
  let changes: [(String, @MainActor (CanvasCore) -> Void)] = [
    ("Delete", { $0.deleteSelection() }), ("Cut", { _ = $0.cutSelection(board: "this") }), ("Colour", { $0.setColor(3) }),
    ("Paste", { $0.paste(clip, board: "this", centre: clear) }),
  ]
  for (name, change) in changes {
    let w = Windows(three)
    w.b.selection = ["z"]
    w.write("x", "written")
    change(w.b)
    #expect(w.writing == nil && w.text("x") == "written" && w.model.undoManager.undoActionName == name)
    w.model.undoManager.undo()
    #expect(w.model.undoManager.undoActionName == "Edit Card" && w.text("x") == "written")
  }
}

@MainActor @Test func aDragGoesOnUntilAnotherWindowChangesTheBoardThenItLandsThere() {
  let w = Windows(three)
  var gripped = 0
  w.b.view.onGrip = { gripped += 1 }
  w.a.press(at: onZ)
  w.a.dragged(to: Point(x: onZ.x + 241, y: onZ.y))
  w.a.dragged(to: Point(x: onZ.x + 243, y: onZ.y))
  #expect(gripped == 1 && w.b.gripped.offset.dx == 3 && w.b.lifted == ["z"], "the other window draws it where the pointer has it")
  w.b.selection = ["x"]
  w.b.setColor(4)
  #expect(w.a.drag == nil && w.model.board.card("z")?.x == 840 && w.model.board.card("x")?.color == 4)
  w.a.dragged(to: Point(x: 0, y: 0))
  w.a.release()
  #expect(w.model.board.card("z")?.x == 840)
}

/// Someone else gets there first with what another window only pressed: the writing here goes on.
@MainActor @Test func aPressRefusedOrGivenUpEndsNoWritingInAnotherWindow() {
  let w = Windows(three)
  w.write("x", "written")
  w.b.press(at: onZ)
  #expect(w.b.refused(["z"]) && w.b.drag == nil)
  w.b.press(at: onZ)
  w.b.cancel()
  #expect(w.writing == "x" && w.model.inGesture && w.text("x") == "written")
}

@MainActor @Test func anUndoGoesToWhatChangedInTheWindowItWasAskedInAlone() {
  let w = Windows(three)
  var went: [String] = []
  w.a.view.onStep = { _ in went.append("a") }
  w.b.view.onStep = { _ in went.append("b") }
  w.write("x", "written")
  #expect(w.model.unfinished(besides: w.b.view) == "Edit Card" && w.model.unfinished(besides: w.a.view) == nil)
  w.model.act(w.b.view)
  w.model.undoManager.undo()
  #expect(w.writing == nil && w.model.board == three && went == ["b"])
  w.model.act(w.a.view)
  w.model.undoManager.redo()
  #expect(w.text("x") == "written" && went == ["b", "a"])
}
