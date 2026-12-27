import Testing
@testable import BreezyKit

/// The view's centre in the world at 100 %, and where another zoom puts it, off the grid.
private let centres = [Point(x: 600, y: 408), Point(x: 812.5, y: 531.25)]

@MainActor private func made(_ n: Int, on b: Board, near c: Point) -> Board {
  let canvas = CanvasCore(model: BoardModel(board: b))
  canvas.heightOf = h48
  canvas.shown = { canvas.board }
  for _ in 0..<n {
    let id = canvas.placeCard(near: c, shownHeight: h48)
    canvas.model.update { $0.setText(id, "Idea") }
    canvas.model.end("New Card")
  }
  return canvas.board
}

private func covering(_ b: Board, _ heightOf: HeightOf = h48) -> Int {
  let r = b.cards.map { $0.rect(height: heightOf($0.id)) }
  return r.indices.reduce(0) { n, i in n + r[(i + 1)...].filter { $0.intersects(r[i]) }.count }
}

@MainActor @Test(arguments: centres) func newCardsOnAnEmptyBoardCoverNoOther(c: Point) {
  let b = made(8, on: board([]), near: c)
  #expect(b.cards.count == 8 && covering(b) == 0)
}

@MainActor @Test(arguments: centres) func aNewCardAmongLooseOnesCoversNone(c: Point) {
  let x = snap(c.x), y = snap(c.y)
  // "a" leaves just room for one in the middle of the view
  let four = [card("a", x + 144, y - 24), card("b", x - 408, y - 24), card("c", x - 120, y - 120), card("d", x - 120, y + 72)]
  let b = made(1, on: board(four), near: c)
  #expect(b.cards.count == 5 && covering(b) == 0)
}

/// Each card grows to its lines once made, as one types; the next is made with nothing selected.
@MainActor @Test(arguments: [[1, 2, 3, 4, 5, 6, 7], [7, 6, 5, 4, 3, 2, 1], [1, 7, 1, 7, 1, 7], [1, 3, 1, 5, 2, 7]])
func newCardsNeverComeToLieOnOneAnotherAsTheyAreWritten(lines: [Int]) {
  for c in centres {
    let canvas = CanvasCore(model: BoardModel(board: board([])))
    var heights: [String: Double] = [:]
    let tall: HeightOf = { heights[$0] ?? 48 }
    canvas.heightOf = tall
    canvas.shown = { canvas.board }
    for n in lines {
      let id = canvas.placeCard(near: c, shownHeight: tall)
      canvas.model.update { $0.setText(id, "Idea") }
      heights[id] = Double(n + 1) * Metrics.grid
      canvas.model.end("New Card")
      #expect(covering(canvas.board, tall) == 0, "\(lines), at \(n)")
    }
  }
}

/// In a lane of two columns, the one in the middle of the view takes it at its end.
@MainActor @Test(arguments: centres) func aNewCardInALaneGoesToTheEndOfItsColumn(c: Point) {
  let l = lane("l", snap(c.x) - 432, snap(c.y) - 360, 576, 720)
  let b = made(1, on: board([], [l]), near: c)
  #expect(b.cards.map { [$0.x, $0.y] } == [[l.x + 312, l.y + Metrics.laneHeader + Metrics.grid]])
}

/// ⇧⌘N on a board of three lanes, the middle one in the middle of the view, as the app's canvas does it.
@MainActor private final class Series {
  let canvas: CanvasCore
  var writing: String?
  var theirs: [String: LiveFields] = [:]
  var view = Rect(x: 0, y: 0, w: 960, h: 720)
  var heights: [String: Double] = [:]

  init(_ cards: [Card], lanes: [Lane] = [lane("l", 24, 0, 288, 384), lane("m", 336, 0, 288, 384), lane("r", 648, 0, 288, 384)]) {
    canvas = CanvasCore(model: BoardModel(board: board(cards, lanes)))
    canvas.heightOf = { [unowned self] in tall($0) }
    canvas.tallOf = { _ in 48 }
    canvas.drawnRect = { [unowned self] in $0.rect(height: tall($0.id)) }
    canvas.overlay = { [unowned self] in theirs }
  }

  func tall(_ id: String) -> Double { heights[id] ?? 48 }

  func write(_ text: String) {
    heights[writing!] = Double(text.split(separator: "\n", omittingEmptySubsequences: false).count + 1) * Metrics.grid
    canvas.model.type(writing!, text, depth: 1, stepped: false, heightOf: tall)
  }

  func done() {
    if let id = writing { canvas.model.endTyping(id, "New Card", heightOf: tall) }
    writing = nil
  }

  @discardableResult func next(_ text: String = "", meanwhile: (inout Board) -> Void = { _ in }) -> String {
    let place = canvas.nextPlace(writing: writing, in: view)
    done()
    var b = canvas.board
    meanwhile(&b)
    canvas.model.applyRemote(b)
    let id = canvas.placeCard(below: place, near: Point(x: 480, y: 360), shownHeight: tall)
    canvas.selection = [id]
    canvas.model.beginTyping()
    writing = id
    if !text.isEmpty { write(text) }
    return id
  }

  /// The texts down the column at `x`, all a line apart from the lane's top.
  func column(_ x: Double = 48) -> [String] {
    let c = canvas.board.cards.filter { $0.x == x }.sorted { $0.y < $1.y }
    #expect(c.enumerated().allSatisfy { $1.y == Metrics.stackTop + Double($0) * 72 })
    return c.map(\.text)
  }
}

/// a, b and c in the left lane.
private let three = [card("a", 48, 72, "a"), card("b", 48, 144, "b"), card("c", 48, 216, "c")]

@MainActor @Test func newCardsGoDownTheLaneFromTheOneSelectedEachAnUndoStep() {
  let s = Series(three)
  s.canvas.selection = ["a"]
  for t in ["1", "2", "3", "4", "5"] { s.next(t) }
  s.done()
  #expect(s.column() == ["a", "1", "2", "3", "4", "5", "b", "c"])
  for n in (0..<5).reversed() {
    s.canvas.model.undoManager.undo()
    #expect(s.column() == ["a"] + ["1", "2", "3", "4", "5"].prefix(n) + ["b", "c"])
  }
  #expect(!s.canvas.model.undoManager.canUndo && s.canvas.board == board(three, s.canvas.board.lanes))
}

@MainActor @Test func aNewCardGoesInTheColumnOfTheOneSelected() {
  let two = [card("a", 48, 72, "a"), card("b", 48, 144, "b"), card("x", 336, 72, "x"), card("y", 336, 144, "y")]
  let s = Series(two, lanes: [lane("l", 24, 0, 576, 384)])
  s.canvas.selection = ["x"]
  s.next("1")
  s.done()
  #expect(s.column(336) == ["x", "1", "y"] && s.column() == ["a", "b"])
}

@MainActor @Test func theNextOfACardLeftBlankGoesWhereThatStood() {
  for first in ["a", "c"] {
    let s = Series(three)
    s.canvas.selection = [first]
    let blank = s.next(), stood = s.canvas.board.card(blank)
    let next = s.next(), now = s.canvas.board.card(next)
    #expect(s.canvas.board.card(blank) == nil && now?.x == 48 && now?.y == stood?.y, "below \(first)")
  }
  // the lane's first card, emptied
  let s = Series(three)
  s.canvas.selection = ["a"]
  s.canvas.model.beginTyping()
  s.writing = "a"
  s.write("")
  s.next("1")
  s.done()
  #expect(s.column() == ["1", "b", "c"])
}

@MainActor @Test func aNewCardGoesBelowItsNeighbourWhateverTheOtherDidAsTheWritingEnded() {
  let s = Series(three)
  s.canvas.selection = ["b"]
  s.next()
  s.next("1") { b in
    b.cards.append(card("new", 48, 74, "new"))
    b.gravity(h48)
  }
  s.done()
  #expect(s.column() == ["a", "new", "b", "1", "c"])
  let id = s.next("2") { $0.remove(["l"]) }
  #expect(s.canvas.board.card(id)?.x == 360, "its lane gone: the middle one")
}

@MainActor @Test func aNewCardGoesBelowOneTheOtherIsMakingThere() {
  let s = Series(three)
  s.canvas.selection = ["c"]
  s.theirs = ["t": ["kind": .string("card"), "pos": Records.pair(48, 288), "text": .string("theirs")]]
  #expect(s.canvas.shown().card("t")?.y == 288)
  let id = s.next("1")
  #expect(s.canvas.shown().card("t")?.y == 288 && s.canvas.board.card(id)?.y == 360)
}

@MainActor @Test func aNewCardGoesBelowItsNeighbourWhileTheOtherWritesMoreInOneAboveOrBelow() {
  for (selected, want) in [("a", ["a", "1", "b", "c"]), ("c", ["a", "b", "c", "1"])] {
    let s = Series(three)
    s.canvas.tallOf = { _ in 192 }
    s.theirs = ["b": ["text": .string("b, and more")]]
    s.canvas.selection = [selected]
    s.next("1")
    #expect(s.column() == want && s.canvas.shown().card("b")?.text == "b, and more")
  }
}

@MainActor @Test func withoutOneCardInALaneAndInSightANewOneGoesToTheMiddleLane() {
  let low = (0..<12).map { card("\($0)", 48, 72 + 72 * Double($0), "\($0)") } + [card("loose", 48, 1200, "loose")]
  for selected: Set<String> in [[], ["0", "1"], ["0", "l"], ["11"], ["loose"]] {
    let s = Series(low, lanes: [lane("l", 24, 0, 288, 936), lane("m", 336, 0, 288, 384)])
    s.canvas.selection = selected
    let id = s.next()
    #expect(s.canvas.board.card(id)?.x == 360, "\(selected.sorted())")
  }
}

@MainActor @Test func newCardsGoToTheEndOfTheLaneSelectedOneBelowTheOther() {
  for named in [false, true] {
    let s = Series(three)
    s.canvas.selection = ["l"]
    // its name still being typed
    if named { s.writing = "l" }
    for t in ["1", "2", "3"] { s.next(t) }
    s.done()
    #expect(s.column() == ["a", "b", "c", "1", "2", "3"], "named \(named)")
  }
  let s = Series(three)
  s.canvas.selection = ["r"]
  for t in ["1", "2"] { s.next(t) }
  s.done()
  #expect(s.column(672) == ["1", "2"], "an empty one")
}

@MainActor @Test func aNewCardGoesBelowWhatTheOtherPutAtTheEndOfTheLaneAsItsNamingEnded() {
  let s = Series(three)
  s.canvas.selection = ["l"]
  s.next("1") { b in
    b.cards.append(card("new", 48, 288, "new"))
    b.gravity(h48)
  }
  s.done()
  #expect(s.column() == ["a", "b", "c", "new", "1"])
  // or is still making there
  let t = Series(three)
  t.theirs = ["t": ["kind": .string("card"), "pos": Records.pair(48, 288), "text": .string("theirs")]]
  t.canvas.selection = ["l"]
  let id = t.next("1")
  #expect(t.canvas.shown().card("t")?.y == 288 && t.canvas.board.card(id)?.y == 360)
}

@MainActor @Test func ofALaneSelectedPartlyInSightTheColumnNearestTheMiddleTakesTheNewCard() {
  for (x, want) in [(720.0, 744.0), (-336, -24)] {
    let s = Series([], lanes: [lane("l", x, 0, 576, 384), lane("m", 336, 0, 288, 384)])
    s.canvas.selection = ["l"]
    let id = s.next()
    #expect(s.canvas.board.card(id)?.x == want, "the lane at \(x)")
  }
}

@MainActor @Test func aLaneSelectedOutOfSightTakesNoNewCard() {
  for x in [960.0, 864, -192] {
    let s = Series([], lanes: [lane("l", x, 0, 288, 384), lane("m", 336, 0, 288, 384)])
    s.canvas.selection = ["l"]
    let id = s.next()
    #expect(s.canvas.board.card(id)?.x == 360, "the lane at \(x)")
  }
}

/// Of `n` lines, the first `n` itself.
private func lines(_ n: Int) -> String { (["\(n)"] + Array(repeating: "more", count: n - 1)).joined(separator: "\n") }

@MainActor @Test(arguments: [[1, 2, 3, 4, 5, 6], [7, 6, 5, 4, 3, 2], [1, 7, 2, 6, 3, 5]], [false, true])
func looseCardsStandInTheOrderTypedEachBelowTheLastAndAnUndoStep(order: [Int], esc: Bool) {
  let s = Series([], lanes: [])
  // the app's follows what one writes
  s.view.h = 2000
  for n in order {
    s.next(lines(n))
    if esc { s.done() }
  }
  s.done()
  let cards = s.canvas.board.cards.sorted { $0.y < $1.y }
  #expect(cards.map(\.text) == order.map(lines) && Set(cards.map(\.x)).count == 1)
  for (a, b) in zip(cards, cards.dropFirst()) { #expect(b.y - a.y - s.tall(a.id) == Metrics.grid) }
  for _ in order { s.canvas.model.undoManager.undo() }
  #expect(!s.canvas.model.undoManager.canUndo && s.canvas.board.cards.isEmpty)
}

@MainActor @Test func aNewCardGoesBelowTheLooseOneSelectedPastWhatLeavesNoRoomForSevenLines() {
  let a = card("a", 360, 96, "a")
  for (below, want) in [(336.0, 408.0), (384, 168)] {
    let s = Series([a, card("b", 360, below, "b")], lanes: [])
    s.canvas.selection = ["a"]
    let id = s.next()
    #expect(s.canvas.board.card(id).map { [$0.x, $0.y] } == [360, want], "the other at \(below)")
  }
  // a lane in the way, and what the other is writing
  let s = Series([a], lanes: [lane("l", 336, 240, 288, 240)])
  s.canvas.selection = ["a"]
  s.theirs = ["t": ["kind": .string("card"), "pos": Records.pair(360, 504), "text": .string("theirs")]]
  let id = s.next("1")
  #expect(s.canvas.board.card(id).map { [$0.x, $0.y] } == [360, 576])
}

@MainActor @Test func theNextOfALooseCardLeftBlankGoesWhereThatStood() {
  let s = Series([card("a", 360, 96, "a")], lanes: [])
  s.canvas.selection = ["a"]
  let blank = s.next(), next = s.next()
  #expect(s.canvas.board.card(blank) == nil && s.canvas.board.card(next)?.y == 168)
}

/// As after a click on the empty board.
@MainActor @Test func withNoLooseCardSelectedTheNextGoesNearTheMiddleAndCoversNone() {
  let s = Series([], lanes: [])
  for n in [1, 7, 3, 5, 2, 6] {
    s.next(lines(n))
    s.done()
    s.canvas.selection = []
  }
  #expect(covering(s.canvas.board, s.tall) == 0)
}
