import Testing
@testable import BreezyKit

private let view = Rect(x: 0, y: 0, w: 1200, h: 800)

@MainActor private func canvas(_ b: Board) -> CanvasCore {
  let c = CanvasCore(model: BoardModel(board: b))
  c.heightOf = h48
  return c
}

/// Three lanes, the middle one empty, and two loose cards right of them.
@MainActor private func lanes() -> CanvasCore {
  canvas(board(
    [card("a", 24, 72), card("b", 24, 144), card("c", 24, 216), card("x", 648, 72), card("y", 648, 144), card("p", 960, 0), card("q", 1008, 312)],
    [lane("l", 0, 0, 288), lane("m", 312, 0, 288), lane("n", 624, 0, 288, 240)]))
}

@MainActor private func walk(_ c: CanvasCore, _ ways: [Way], extend: Bool = false) -> [String?] { ways.map { c.step($0, extend: extend, in: view) } }

@MainActor @Test func arrowsGoFromCardToCardThroughLanes() {
  let c = lanes()
  #expect(walk(c, [.down, .down, .down, .down]) == ["a", "b", "c", "c"], "from the first in view down its lane, and no further")
  #expect(c.selection == ["c"])
  // the empty lane, then as high as the lane reaches, whatever its length, then the loose card nearest that way
  #expect(walk(c, [.right, .right, .left, .left]) == ["m", "x", "m", "a"])
  #expect(walk(c, [.down, .up, .up, .up]) == ["b", "a", "l", "l"], "the lane itself stands above its top card")
  #expect(walk(c, [.right, .right, .down]) == ["m", "x", "y"])
  c.selection = ["y"]
  #expect(walk(c, [.right, .down, .left]) == ["p", "q", "y"])
  c.selection = ["p"]
  #expect(walk(c, [.left]) == ["x"])
}

@MainActor @Test func arrowsGoToTheNextLaneFromLowInALongOne() {
  let tall = (0..<12).map { card("a\($0)", 24, 72 + 72 * Double($0)) }
  let c = canvas(board(tall + [card("b", 336, 72), card("c", 648, 864)], [lane("l", 0, 0, 288, 960), lane("m", 312, 0, 288, 240), lane("n", 624, 0, 288, 960)]))
  c.selection = ["a11"]
  #expect(walk(c, [.right, .right, .left]) == ["b", "c", "b"])
}

@MainActor @Test func arrowsGoToTheNearestLooseCardThatWay() {
  // one card in the middle, one each way, and one further off in line
  let c = canvas(board([card("o", 480, 480), card("u", 500, 300), card("d", 460, 600), card("l", 100, 500), card("r", 800, 460), card("rr", 1200, 480)]))
  for (way, want) in [(Way.up, "u"), (.down, "d"), (.left, "l"), (.right, "r")] {
    c.selection = ["o"]
    #expect(c.step(way, in: view) == want)
  }
  #expect(c.step(.right, in: view) == "rr")
  #expect(c.step(.right, in: view) == "rr", "none further on")
}

@MainActor @Test func arrowsCrossTheColumnsOfAWideLane() {
  let c = canvas(board([card("a", 24, 72), card("b", 24, 144), card("x", 288, 72), card("y", 288, 144)], [lane("l", 0, 0, 552)]))
  c.selection = ["b"]
  #expect(walk(c, [.right, .up, .left, .down]) == ["y", "x", "a", "b"])
}

@MainActor @Test func shiftAndArrowsExtendAndTakeBack() {
  let c = lanes()
  c.selection = ["a"]
  #expect(walk(c, [.down, .down], extend: true) == ["b", "c"])
  #expect(c.selection == ["a", "b", "c"])
  #expect(c.step(.up, extend: true, in: view) == "b")
  #expect(c.selection == ["a", "b"])
  // past the empty lane, as a lane is not added
  #expect(c.step(.right, extend: true, in: view) == "y")
  #expect(c.selection == ["a", "b", "y"])
  #expect(c.step(.up, in: view) == "x")
  #expect(c.selection == ["x"])
  // from a card clicked with ⇧ on
  c.press(at: Point(x: 30, y: 80), shift: true)
  #expect(c.step(.down, extend: true, in: view) == "b")
  #expect(c.selection == ["x", "a", "b"])
  c.selection = Set(c.board.cards.map(\.id))
  #expect(c.step(.left, in: view) != nil)
  #expect(c.selection.count == 1, "of all, one is left")
}

@MainActor @Test func arrowsPassOverWhatAnotherHolds() {
  let c = lanes()
  c.taken = { ["b", "m"] }
  c.selection = ["a"]
  #expect(walk(c, [.down, .right]) == ["c", "y"])
  // taken while selected here: from there on
  c.selection = ["a"]
  c.taken = { ["a"] }
  c.lose(["a"])
  #expect(c.step(.down, in: view) == "b")
}

@MainActor @Test func theFirstArrowSelectsTheLastCardSelectedOrTheFirstInView() {
  let c = lanes()
  #expect(c.enter(in: Rect(x: 600, y: 50, w: 600, h: 700)) == "x")
  #expect(c.enter(in: view) == nil, "with one selected it stays")
  c.selection = []
  #expect(c.step(.left, in: view) == "x")
  c.selection = []
  #expect(c.step(.left, in: Rect(x: 0, y: 0, w: 300, h: 700)) == "a", "the last is out of view")
  #expect(canvas(board()).step(.down, in: view) == nil)
  let empty = canvas(board([], [lane("l", 0, 0, 288)]))
  #expect(empty.step(.down, in: view) == "l")
}

@MainActor @Test func anArrowTurnsTheCardLeftBackAndWaitsForADrag() {
  let c = lanes()
  c.selection = ["a"]
  c.turnSelected()
  c.step(.down, in: view)
  #expect(c.turned == nil)
  c.press(at: Point(x: 30, y: 150))
  c.dragged(to: Point(x: 30, y: 500))
  #expect(c.step(.down, in: view) == nil)
  #expect(!c.canMove(.up))
}

@MainActor @Test func aCardMovesByKeyWithinItsLaneAndToTheNext() {
  let c = lanes()
  func column(_ x: Double) -> [String] { c.board.cards.filter { $0.x == x }.sorted { $0.y < $1.y }.map(\.id) }
  c.selection = ["b"]
  #expect(c.move(.down))
  #expect(column(24) == ["a", "c", "b"])
  #expect(!c.canMove(.down))
  c.move(.up)
  c.move(.up)
  #expect(column(24) == ["b", "a", "c"])
  #expect(!c.canMove(.up) && !c.canMove(.left))
  c.model.undoManager.undo()
  #expect(column(24) == ["a", "b", "c"], "a step for each")
  c.move(.right)
  #expect(column(336) == ["b"] && c.board.card("b")!.y == 72)
  #expect(column(24) == ["a", "c"] && c.board.card("c")!.y == 144, "the lane closes up")
  c.move(.right)
  #expect(column(648) == ["b", "x", "y"])
  #expect(!c.canMove(.right), "loose cards are no lane")
  #expect(c.selection == ["b"])
  for some in [["a", "b"], ["l"], []] as [Set<String>] {
    c.selection = some
    #expect(!c.move(.down), "\(some)")
  }
}

@MainActor @Test func aLooseCardMovesAGridStepAndAKeyHeldIsOneStep() {
  let c = lanes()
  c.selection = ["q"]
  c.model.perform("Colour") { $0.setColor(["p"], 3) }
  c.move(.down)
  c.move(.down, again: true)
  c.move(.down, again: true)
  #expect(c.board.card("q")!.y == 384)
  c.model.undoManager.undo()
  #expect(c.board.card("q")!.y == 312 && c.board.card("p")!.color == 3)
  c.model.undoManager.redo()
  #expect(c.board.card("q")!.y == 384)
  // what another did in between is not taken back with it
  c.move(.right)
  var theirs = c.board
  theirs.setText("p", "theirs")
  c.model.applyRemote(theirs)
  c.move(.right, again: true)
  c.model.undoManager.undo()
  c.model.undoManager.undo()
  #expect(c.board.card("p")!.text == "theirs")
}

@MainActor @Test func spaceTurnsWhatAKeySelectedUntilThePointerMoves() {
  let at = Point(x: 30, y: 80)
  /// Clicks "a", does `key`, and gives what Space turns, then what it does with the pointer moved a little.
  func turned(_ key: (CanvasCore) -> Void) -> [String?] {
    let c = lanes()
    c.turn = { [weak c] in c?.turned = $0 }
    c.press(at: at)
    c.release()
    key(c)
    c.turnCard()
    let first = c.turned
    c.turned = nil
    c.hover(at: Point(x: 31, y: 80))
    c.turnCard()
    return [first, c.turned]
  }
  #expect(turned { _ in } == ["a", "a"])
  #expect(turned { $0.step(.down, in: view) } == ["b", "a"])
  #expect(turned { $0.step(.right, in: view) } == [nil, "a"], "an empty lane has no back, and the card left behind isn't meant")
  #expect(turned { $0.step(.down, extend: true, in: view) } == [nil, "a"], "nor is one of several")
  #expect(turned { $0.selection = ["b"] } == ["b", "a"], "Find's Esc, a paste, a new card")
  #expect(turned { $0.move(.down) } == ["a", "b"], "moved from under the pointer, where the next one now lies")
  #expect(turned { $0.selection = [] } == ["a", "a"], "with nothing selected the pointer counts")
}
