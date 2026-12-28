import Testing
@testable import BreezyKit

@MainActor private func canvas(_ b: Board) -> CanvasCore {
  let c = CanvasCore(model: BoardModel(board: b))
  c.heightOf = h48
  return c
}

@MainActor @Test func aCardDraggedIntoALaneLandsInItsColumnAsOneStep() {
  let c = canvas(board([card("a", 24, 72), card("d", 600, 72)], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 620, y: 90))
  c.dragged(to: Point(x: 50, y: 200))
  #expect(c.held.ids == ["d"])
  #expect(c.scene.cards.first { $0.id == "d" }.map { ($0.x, $0.y) }! == (30, 200 - 18))
  c.release()
  #expect(c.board.card("d").map { ($0.x, $0.y) }! == (24, 144))
  #expect(c.selection == ["d"])
  #expect(c.held == Grip())
  c.model.undoManager.undo()
  #expect(c.board.card("d").map { ($0.x, $0.y) }! == (600, 72))
}

@MainActor @Test func aPressMovingThreePointsOrLessStaysAClick() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)]))
  c.selection = ["a", "b"]
  c.press(at: Point(x: 10, y: 10))
  c.dragged(to: Point(x: 12, y: 12))
  #expect(c.held.ids.isEmpty)
  c.release()
  #expect(c.selection == ["a"])
  #expect(c.board.card("a")!.x == 0)
}

@MainActor @Test func aBoxSelectsWhatItTouchesAndShiftAddsToTheSelection() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0), card("c", 600, 0)]))
  c.selection = ["c"]
  c.press(at: Point(x: 0, y: 200), shift: true)
  c.dragged(to: Point(x: 310, y: 40))
  #expect(c.marquee == Rect(x: 0, y: 40, w: 310, h: 160))
  #expect(c.selection == ["a", "b", "c"])
  c.release()
  #expect(c.marquee == nil)
}

@MainActor @Test func dragByTheHeaderMovesALaneWithItsCards() {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: Point(x: 196, y: 58))
  #expect(c.held.ids == ["l", "a"])
  c.release()
  #expect(c.board.lane("l").map { ($0.x, $0.y) }! == (96, 48))
  #expect(c.board.card("a").map { ($0.x, $0.y) }! == (120, 120))
}

/// By its header or corner, with another lane where it was before.
@MainActor @Test(arguments: [false, true]) func thePressThatEndsAnEditTakesTheLaneThatShowsThere(corner: Bool) {
  let c = canvas(board([card("e", 1200, 0)], [lane("l", 0, 0, 288), lane("m", 480, 0, 288)]))
  let theirs = board([card("e", 1200, 0)], [lane("l", 480, 0, 288), lane("m", 0, 0, 288)])
  c.shown = { theirs }
  let p = corner ? Point(x: 760, y: 712) : Point(x: 500, y: 10)
  let hit = c.hit(at: p)
  c.model.applyRemote(board([card("e", 1200, 0)], [lane("m", 480, 0, 288), lane("l", 0, 0, 288)]))
  c.press(at: p, on: hit)
  #expect(c.selection == ["l"])
  #expect(c.drag?.kind == (corner ? .resize : .lane))
  // all is drawn as the board has it by now: left drawn there, "m" would lie under the drop, which then moves clear of it
  c.shown = { [unowned c] in c.board }
  c.dragged(to: Point(x: p.x + 48, y: p.y + 48))
  c.release()
  #expect(c.board.lane("l") == (corner ? lane("l", 0, 0, 336, 768) : lane("l", 48, 48, 288)))
  #expect(c.board.lane("m") == lane("m", 480, 0, 288))
}

/// The system counts on through ⇧-presses, which start no double-click.
@MainActor @Test(arguments: [Point(x: 100, y: 90), Point(x: 100, y: 10)]) func aShiftPressThatAddsOrTakesStartsNoDoubleClick(at p: Point) {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 288)]))
  var doubles = 0
  c.onDoubleClick = { _ in doubles += 1 }
  for n in 1...2 {
    c.press(at: p, clickCount: n, shift: true)
    c.release()
  }
  #expect(c.selection.isEmpty)
  c.press(at: p, clickCount: 3)
  #expect(c.drag != nil)
  c.release()
  #expect(doubles == 0)
  c.press(at: p, clickCount: 4)
  #expect(doubles == 1)
  c.release()
  // a new series counts from one again
  c.press(at: p, clickCount: 1)
  c.release()
  c.press(at: p, clickCount: 2)
  #expect(doubles == 2)
}

@MainActor @Test func aShiftPressOnTheEmptyBoardStillStartsADoubleClick() {
  let c = canvas(board([]))
  var doubles = 0
  c.onDoubleClick = { _ in doubles += 1 }
  c.press(at: Point(x: 10, y: 10), shift: true)
  c.release()
  c.press(at: Point(x: 10, y: 10), clickCount: 2)
  #expect(doubles == 1)
}

@MainActor @Test func whatSomeoneElseHoldsCannotBePressed() {
  let c = canvas(board([card("a", 0, 0)]))
  c.taken = { ["a"] }
  c.press(at: Point(x: 10, y: 10))
  #expect(c.drag == nil)
  #expect(c.selection.isEmpty)
  // only the double-click, which would edit, is refused
  #expect(c.refused == nil)
}

/// #608: a card or lane the other has only just made shows before this board has it.
@MainActor @Test(arguments: [false, true])
func aDoubleClickOnWhatTheOtherHasOnlyJustMadeIsRefusedAndMakesNothing(aLane: Bool) {
  let c = canvas(board([card("a", 0, 0)]))
  var made: [Point] = []
  c.onDoubleClick = { made.append($0) }
  let theirs = aLane ? board([card("a", 0, 0)], [lane("new", 480, 0, 288)]) : board([card("a", 0, 0), card("new", 480, 0)])
  c.shown = { theirs }
  c.taken = { ["new"] }
  let p = Point(x: 490, y: 10)
  c.press(at: p)
  #expect(c.selection.isEmpty)
  #expect(c.drag == nil)
  c.press(at: p, clickCount: 2)
  #expect(c.refused == "new")
  #expect(made.isEmpty)
}

@MainActor @Test func keysTypedAfterARefusedEditGoNowhere() {
  let c = canvas(board([card("a", 0, 0)]))
  c.taken = { ["a"] }
  c.press(at: Point(x: 10, y: 10), clickCount: 2)
  #expect(c.refused == "a")
  c.refuse("a", at: 0)
  // l, space, 3, Return
  for (i, code) in [37, 49, 20, 36].enumerated() { #expect(c.swallows(code: UInt16(code), at: Double(i * 5))) }
  #expect(c.swallows(code: 53, at: 20), "Esc goes nowhere itself")
  #expect(!c.swallows(code: 49, at: 21))
  c.refuse("a", at: 30)
  #expect(!c.swallows(code: 123, at: 31), "an arrow scrolls")
  #expect(!c.swallows(code: 37, at: 32))
  c.refuse("a", at: 40)
  c.endRefusal()
  #expect(!c.swallows(code: 37, at: 41))
}

@MainActor @Test func theBoardGetsItsKeysBackOnceTheOtherLetsGoAndTheTypingPauses() {
  let c = canvas(board([card("a", 0, 0)]))
  c.refuse("a", at: 0)
  // the other let go mid-sentence
  for t in [0.5, 1.5, 3, 4.5] { #expect(c.swallows(code: 37, at: t)) }
  #expect(!c.swallows(code: 37, at: 6.5))
  #expect(c.refused == nil)
}

@MainActor @Test func aSentenceTakenUpAgainAfterTheOtherLetGoRunsNoShortcuts() {
  let c = canvas(board([card("a", 0, 0)]))
  c.refuse("a", at: 0)
  #expect(c.swallows(code: 37, at: 1))
  c.letGo(["b"], at: 2)
  c.letGo(["a"], at: 6)
  #expect(c.swallows(code: 37, at: 6.5))
  #expect(c.swallows(code: 37, at: 8.4))
  #expect(!c.swallows(code: 37, at: 10.4))
}

@MainActor @Test func aRefusalPutsTheDragBack() {
  let c = canvas(board([card("a", 0, 0)]))
  c.press(at: Point(x: 10, y: 10))
  c.dragged(to: Point(x: 200, y: 10))
  #expect(c.refused(["a"]))
  #expect(c.drag == nil)
  #expect(c.board.card("a")!.x == 0)
}

@MainActor @Test func aRefusalWithNoDragIsNone() {
  let c = canvas(board([card("a", 0, 0)]))
  #expect(!c.refused(["a"]))
}

@MainActor @Test func aDoubleClickOnAnyCardsCornerTurnsItOverAndBack() {
  let a = card("a", 0, 0)
  let c = canvas(board([a]))
  #expect(c.hitsFold(a, Point(x: 230, y: 40)))
  #expect(c.hitsFold(a, Point(x: 210, y: 20)))
  #expect(!c.hitsFold(a, Point(x: 200, y: 40)))
  #expect(!c.hitsFold(a, Point(x: 210, y: 10)))
  #expect(!c.hitsFold(a, Point(x: 208, y: 40)))
  #expect(!c.hitsFold(a, Point(x: 230, y: 16)))
  c.press(at: Point(x: 230, y: 40))
  c.release()
  #expect(c.turned == nil)
  #expect(c.selection == ["a"])
  c.press(at: Point(x: 230, y: 40), clickCount: 2)
  #expect(c.turned == "a")
  #expect(c.selection == ["a"])
  #expect(c.drag == nil)
  #expect(c.drawnRect(a) == Rect(x: 0, y: 0, w: 480, h: 288))
  #expect(c.hitsFold(a, Point(x: 460, y: 270)))
  c.press(at: Point(x: 460, y: 270))
  c.release()
  #expect(c.turned == "a")
  c.press(at: Point(x: 460, y: 270), clickCount: 2)
  #expect(c.turned == nil)
}

@MainActor @Test func aDoubleClickOnAnotherCardsCornerTurnsTheTurnedOneBackFirst() {
  let c = canvas(board([card("a", 0, 0), card("b", 600, 0)]))
  c.turned = "a"
  var turns: [String?] = []
  c.turn = { [unowned c] in turns.append($0); c.turned = $0 }
  c.press(at: Point(x: 830, y: 40))
  c.release()
  c.press(at: Point(x: 830, y: 40), clickCount: 2)
  #expect(turns == [nil, "b"])
  #expect(c.selection == ["b"])
}

@MainActor @Test func aTurnedCardIsTallerByEachLineOfItsNotesBlankOnesToo() {
  var a = card("a", 0, 0)
  a.notes = String(repeating: "\n", count: 12)
  let c = canvas(board([a]))
  c.turned = "a"
  #expect(c.drawnRect(a).h == 16 * 24)
}

@MainActor @Test func pressingElsewhereTurnsTheTurnedCardBack() {
  let c = canvas(board([card("a", 0, 0), card("b", 0, 96)]))
  c.turned = "a"
  c.press(at: Point(x: 10, y: 600))
  #expect(c.turned == nil)
}

@MainActor @Test func anOptionPressSelectsThePile() {
  let c = canvas(board([card("a", 24, 72), card("b", 24, 144), card("c", 600, 0)], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 30, y: 80))
  #expect(c.selection == ["a"])
  c.release()
  c.press(at: Point(x: 30, y: 80), option: true)
  #expect(c.selection == ["a", "b"])
}

@MainActor @Test func theSelectionTellsOfChangesOnlyAndLeavesOutWhatOthersHold() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)]))
  var told = 0
  c.onSelection = { told += 1 }
  c.taken = { ["b"] }
  c.selection = ["a", "b"]
  #expect(c.selection == ["a"])
  #expect(told == 1)
  c.selection = ["a"]
  #expect(told == 1)
}

@MainActor @Test func theLaneCornerResizesItAndTheSceneShowsItsGrowthOffTheGrid() {
  let l = lane("l", 0, 0, 288, 720)
  #expect(CanvasCore.hitsCorner(l, Point(x: 280, y: 710)))
  #expect(!CanvasCore.hitsCorner(l, Point(x: 268, y: 710)))
  #expect(!CanvasCore.hitsCorner(l, Point(x: 280, y: 700)))
  let c = canvas(board([], [l]))
  var floats = 0
  c.onFloat = { floats += 1 }
  c.press(at: Point(x: 280, y: 710))
  #expect(c.drag?.kind == .resize)
  c.dragged(to: Point(x: 290, y: 715))
  #expect(c.board.lane("l").map { ($0.w, $0.h) }! == (288, 720))
  #expect(c.held.growth == Vector(dx: 10, dy: 5))
  #expect(c.scene.lanes.map { ($0.w, $0.h) }.first! == (298, 725))
  #expect(floats == 1)
  c.dragged(to: Point(x: 330, y: 715))
  #expect(c.board.lane("l")!.w == 336)
  #expect(floats == 1)
  c.dragged(to: Point(x: 331, y: 715))
  #expect(floats == 2)
  c.dragged(to: Point(x: 330, y: 763))
  #expect(c.board.lane("l")!.h == 768)
  c.release()
  #expect(c.board.lane("l").map { ($0.w, $0.h) }! == (336, 768))
  #expect(c.model.undoManager.undoActionName == "Resize Lane")
}

@MainActor @Test func aDraggedLaneIsShownWhereThePointerHoldsIt() {
  let c = canvas(board([], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: Point(x: 110, y: 15))
  #expect(c.scene.lanes.map { ($0.x, $0.y) }.first! == (10, 5))
}

@MainActor @Test func belowItsHeaderALaneIsNoHandle() {
  let c = canvas(board([], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 100, y: 48))
  #expect(c.drag?.kind == .marquee)
}

@MainActor @Test func belowItsHeaderALaneTakenElsewhereStopsNoPress() {
  let c = canvas(board([], [lane("l", 0, 0, 288)]))
  c.taken = { ["l"] }
  c.press(at: Point(x: 100, y: 48))
  #expect(c.drag?.kind == .marquee)
}

@MainActor @Test func aLaneOverAnotherHidesNeitherItsCornerNorItsHeaderWithItsBody() {
  // over's body covers under's corner and header
  let c = canvas(board([], [lane("under", 0, 0, 288), lane("over", 24, -60, 288, 800)]))
  c.press(at: Point(x: 280, y: 710))
  #expect(c.drag?.kind == .resize && c.drag?.id == "under")
  c.release()
  c.press(at: Point(x: 30, y: 10))
  #expect(c.drag?.kind == .lane && c.drag?.id == "under")
}

@MainActor @Test func spaceTurnsTheCardADragLeftThePointerOn() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)]))
  c.press(at: Point(x: 600, y: 100))
  c.dragged(to: Point(x: 10, y: 10))
  c.release()
  #expect(c.selection == ["a", "b"])
  c.turnCard()
  #expect(c.turned == "a")
}

@MainActor @Test func aTurnedCardDeletedIsTurnedBackAsTheWebAppDoes() {
  let c = canvas(board([card("a", 0, 0)]))
  c.selection = ["a"]
  c.turnCard()
  c.deleteSelection()
  #expect(c.turned == nil)
}

@MainActor @Test func theViewGoesToWhatAnUndoChangedOutOfSight() {
  let c = canvas(board([card("a", 0, 0), card("b", 2400, 0)]))
  let area = Rect(x: -100, y: -100, w: 1000, h: 600)
  var went: [Vector] = []
  c.view.onStep = { went.append(c.stepShift(from: $0, in: area, zoom: 1)) }
  c.model.perform("Colour") { $0.setColor(["b"], 2) }
  c.model.undoManager.undo()
  c.model.undoManager.redo()
  let far = c.drawnRect(c.board.card("b")!).revealShift(in: area)
  #expect(far.dx < 0 && went == [far, far])
  // one of what changed shows: nothing moves
  went = []
  c.model.perform("Delete") { $0.remove(["a", "b"]) }
  c.model.undoManager.undo()
  #expect(went == [Vector()])
}

@MainActor @Test func deleteDuringADragDoesNothing() {
  let c = canvas(board([card("a", 0, 0)], [lane("l", 960, 0, 288)]))
  // a card pressed and then moved, a lane's header and its corner
  for (p, to) in [(Point(x: 10, y: 10), Point(x: 300, y: 10)), (Point(x: 1000, y: 10), Point(x: 1300, y: 10)), (Point(x: 1240, y: 710), Point(x: 1300, y: 760))] {
    c.press(at: p)
    c.key(code: 51, chars: "\u{7f}")
    c.dragged(to: to)
    c.deleteSelection()
    #expect(c.drag != nil && c.model.inGesture && c.board.card("a") != nil && c.board.lane("l") != nil)
    c.cancel()
  }
}

@MainActor @Test func aPressMovingExactlyThreePointsStaysAClick() {
  let c = canvas(board([card("a", 0, 0)]))
  c.press(at: Point(x: 10, y: 10))
  c.dragged(to: Point(x: 13, y: 10))
  #expect(c.held.ids.isEmpty)
}

@MainActor @Test func spaceTurnsTheOneSelectedCardAndEscTurnsItBackThenClears() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)], [lane("l", 0, 600)]))
  c.selection = ["a", "b"]
  #expect(c.key(code: 49, chars: " "))
  #expect(c.turned == nil)
  c.selection = ["l"]
  c.key(code: 49, chars: " ")
  #expect(c.turned == nil)
  c.selection = ["a"]
  c.key(code: 49, chars: " ")
  #expect(c.turned == "a")
  c.key(code: 49, chars: " ")
  #expect(c.turned == nil)
  c.key(code: 49, chars: " ")
  #expect(c.key(code: 53, chars: "\u{1b}"))
  #expect(c.turned == nil)
  #expect(c.selection == ["a"])
  c.key(code: 53, chars: "\u{1b}")
  #expect(c.selection.isEmpty)
  #expect(!c.key(code: 0, chars: "a"))
}

@MainActor @Test func aLetterOpensTheOneCardSelectedAndNothingElse() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)], [lane("l", 0, 600)]))
  for (selection, want) in [([], nil), (["a"], "a"), (["a", "b"], nil), (["l"], nil), (["a", "l"], nil)] as [(Set<String>, String?)] {
    c.selection = selection
    #expect(c.opens(at: 0) == want)
  }
  c.selection = ["a"]
  c.press(at: Point(x: 10, y: 10))
  #expect(c.opens(at: 0) == nil, "the card under a pressed button")
  c.release()
  #expect(c.refused == nil)
  // the other takes the card selected here
  c.taken = { ["a"] }
  c.lose(["a"])
  #expect(c.selection.isEmpty && c.lost == "a")
  #expect(c.opens(at: 0) == nil)
  #expect(c.refused == "a")
  #expect(c.swallows(code: 37, at: 1), "the rest of what is typed goes nowhere")
  c.endRefusal()
  #expect(c.lost == nil)
  let after: [(String, () -> Void)] = [
    ("a click on the ground", { c.press(at: Point(x: 900, y: 900)); c.release() }),
    ("Esc", { c.key(code: 53, chars: "\u{1b}") }),
    ("another selected, then none", { c.selection = ["b"]; c.selection = [] }),
    ("the other lets go", { c.taken = { [] } }),
  ]
  for (what, act) in after {
    c.taken = { [] }
    c.selection = ["a"]
    c.taken = { ["a"] }
    c.lose(["a"])
    #expect(c.lost == "a")
    act()
    #expect(c.lost == nil, "\(what)")
  }
}

@MainActor @Test func whatTypesIsACharacterOrADeadKey() {
  for s in ["a", "L", "9", "ß", "@", "д", "かな", "🙂", ""] { #expect(CanvasCore.types(s)) }
  for s in ["\r", "\t", "\u{1b}", "\u{7f}", "\u{3}", "\u{f700}", "\u{f728}"] { #expect(!CanvasCore.types(s)) }
}

@MainActor @Test func turnOverInTheMenuTurnsTheSelectedCardWhereverThePointerIs() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)]))
  c.hover(at: Point(x: 310, y: 10))
  c.selection = ["a"]
  c.turnSelected()
  #expect(c.turned == "a")
  c.turnSelected()
  #expect(c.turned == nil)
  c.turnSelected()
  c.selection = []
  c.turnSelected()
  #expect(c.turned == nil)
}

/// A digit is no key of the board's: the Mac app writes it on the card selected.
@MainActor @Test func theBoardTakesNoDigit() {
  let c = canvas(board([card("a", 0, 0)]))
  c.selection = ["a"]
  for (code, k) in [(18, "1"), (19, "2"), (20, "3"), (21, "4"), (23, "5")] { #expect(!c.key(code: UInt16(code), chars: k)) }
  #expect(c.board.cards[0].color == 1)
}

/// D8: Russian's д is on L's key; ł and é are Latin letters of their own.
@MainActor @Test func theBoardsKeysWorkByTheirPlaceOnALayoutOfAnotherScript() {
  #expect(CanvasCore.latin("д", code: 37) == "l")
  #expect(CanvasCore.latin("Д", code: 37) == "l")
  #expect(CanvasCore.latin("٣", code: 20) == "٣")
  #expect(CanvasCore.latin("я", code: 6) == "я")
  for c in ["l", "ł", "é", "\u{f700}", ""] { #expect(CanvasCore.latin(c, code: 37) == c) }
}

@MainActor @Test func cutIsOneUndoStepAndLeavesLanes() {
  let c = canvas(board([card("a", 400, 40), card("b", 700, 40)], [lane("l", 0, 0, 288)]))
  c.selection = ["a", "b", "l"]
  #expect(c.cutSelection(board: "x")?.cards.count == 2)
  #expect(c.board.cards.isEmpty && c.board.lanes.count == 1)
  c.model.undoManager.undo()
  #expect(c.board.cards.count == 2)
  #expect(c.flight.recording().entries.map(\.what) == ["copy", "cut"])
}

@MainActor @Test func pasteOf200CardsIsOneUndoStepThatUndoTakesBackWhole() {
  let cards = (0..<200).map { card("c\($0)", 400 + Double($0 % 20) * 260, 40 + Double($0 / 20) * 80) }
  let c = canvas(board(cards, [lane("l", 0, 0, 288)]))
  c.selection = Set(cards.map(\.id))
  let clip = c.copySelection(board: "x")!
  c.paste(clip, board: "x", centre: Point(x: 0, y: 3000))
  #expect(c.board.cards.count == 400)
  #expect(c.selection.count == 200)
  #expect(c.selection.isDisjoint(with: cards.map(\.id)))
  c.model.undoManager.undo()
  #expect(c.board.cards.count == 200)
}

@MainActor @Test func textPastedMakesOneCardOfItInTheClearSpaceNearestTheMiddleSelectedAsOneUndoStep() {
  let c = canvas(board([card("a", 400, 40)], [lane("l", 0, 0, 288)]))
  // the middle on card a
  c.paste(text: "Milk\nEggs\n\nBread", board: "x", centre: Point(x: 520, y: 64))
  #expect(c.board.cards.count == 2)
  guard let id = c.selection.first, c.selection.count == 1, let k = c.board.card(id) else {
    Issue.record("selected \(c.selection)")
    return
  }
  #expect(k.text == "Milk\nEggs\n\nBread" && k.color == 1 && k.w == 240 && k.notes == nil)
  let r = k.rect(height: 48), g = Metrics.grid
  #expect(!Rect(x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g).intersects(c.board.card("a")!.rect(height: 48)))
  let dx = r.x + r.w / 2 - 520, dy = r.y + r.h / 2 - 64
  #expect(abs(dx) < 300 && abs(dy) < 300)
  #expect(!c.board.lanes.contains { $0.rect.intersects(r) })
  #expect(c.model.undoManager.undoActionName == "Paste")
  #expect(c.flight.recording().entries.map(\.what) == ["paste"])
  c.model.undoManager.undo()
  #expect(c.board.cards.map(\.id) == ["a"])
  c.model.undoManager.redo()
  #expect(c.board.cards.map(\.id) == ["a", id] && c.board.card(id)?.text == "Milk\nEggs\n\nBread")
}

@MainActor @Test func textPastedOnAnEmptyBoardStandsWithItsMiddleAtTheMiddleOfTheViewByItsMeasuredHeight() {
  let c = canvas(board())
  c.tallOf = { _ in 240 }
  c.paste(text: "Milk", board: "", centre: Point(x: 600, y: 408))
  let k = c.board.cards[0]
  #expect(k.x + 120 == 600 && k.y + 120 == 408)
}

@MainActor @Test func textPastedDuringADragDoesNothingLeavingATurnedCardTurned() {
  let c = canvas(board([card("a", 400, 40)]))
  c.turned = "a"
  c.model.begin()
  c.paste(text: "Milk", board: "x", centre: Point(x: 0, y: 0))
  #expect(c.board.cards.count == 1)
  #expect(c.turned == "a")
}

@MainActor @Test func copyWithOnlyLanesSelectedReturnsNil() {
  let c = canvas(board([card("a", 400, 40)], [lane("l", 0, 0, 288)]))
  c.selection = ["l"]
  #expect(c.copySelection(board: "x") == nil)
  #expect(c.cutSelection(board: "x") == nil)
  #expect(c.flight.recording().entries.isEmpty)
}

@MainActor @Test func pasteDuringADragDoesNothingLeavingATurnedCardTurned() {
  let c = canvas(board([card("a", 400, 40)]))
  c.selection = ["a"]
  let clip = c.copySelection(board: "x")!
  c.turned = "a"
  c.model.begin()
  c.paste(clip, board: "x", centre: Point(x: 0, y: 0))
  #expect(c.board.cards.count == 1)
  #expect(c.turned == "a")
}

@MainActor @Test func cutDuringADragDoesNothing() {
  let c = canvas(board([card("a", 400, 40)]))
  c.selection = ["a"]
  c.model.begin()
  #expect(c.cutSelection(board: "x") == nil)
  #expect(c.board.cards.count == 1)
  #expect(c.model.inGesture)
}

@MainActor @Test func aLaneDroppedOverALooseCardTakesItIntoItsStackAtOnce() {
  let c = canvas(board([card("a", 400, 300)], [lane("l", 0, 0, 288, 720)]))
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: Point(x: 412, y: 10))
  c.release()
  #expect(c.board.lane("l")!.x == 312)
  #expect(c.board.card("a").map { ($0.x, $0.y) }! == (400, 72))
}

@MainActor @Test func aLaneLetGoShorterThanItsStackOrWidenedOverALooseCardIsSettledAtOnce() {
  let column = { (x: Double) in [card("a", x, 72), card("b", x, 144), card("c", x, 216)] }
  let cases: [(w: Double, cards: [Card], to: Point, h: Double, c: Double)] = [
    (288, column(24), Point(x: 283, y: 235), 288, 216),
    (288, [card("a", 24, 72), card("c", 336, 300)], Point(x: 595, y: 715), 720, 72),
    // it grows for the tall card, past the small ones beside it that it had left out, and then for those
    (552, [card("t", 24, 72)] + column(288), Point(x: 547, y: 163), 288, 216),
  ]
  for (w, cards, to, h, y) in cases {
    let before = board(cards, [lane("l", 0, 0, w, 720)]), c = canvas(before)
    c.heightOf = { $0 == "t" ? 168 : 48 }
    c.press(at: Point(x: w - 5, y: 715))
    c.dragged(to: to)
    // while the pointer holds it, it is as small as it is made, and the cards stay; widened to two columns, the card it
    // had goes along into the first
    #expect(c.board.lane("l")!.h == snap(to.y + 5))
    #expect(c.board.cards == (to.x > w ? [card("a", 30, 72), cards[1]] : cards))
    c.release()
    #expect(c.board.lane("l")!.h == h)
    #expect(c.board.card("c")!.y == y)
    c.model.undoManager.undo()
    #expect(c.board == before)
  }
}

// a click is no change, as on the web, whose press on a header begins no drag: the Swift core settled a loose card at a
// click, so the Mac's board moved where the partner's stayed (#558)
@MainActor @Test func aClickOnALanesHeaderLeavesALooseCardWhereItLies() {
  let c = canvas(board([card("a", 24, 300)], [lane("l", 0, 0, 288, 720)]))
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: Point(x: 102, y: 11))
  c.release()
  #expect(c.board.card("a").map { ($0.x, $0.y) }! == (24, 300))
}

/// Only a drag while another writes lands as drawn (#645).
@MainActor @Test func aCardDraggedWhileNobodyWritesLandsByWhereTheOthersStoodAsItBegan() {
  let c = canvas(board([card("a", 120, 144), card("d", 216, 144), card("b", 48, 72)], [lane("l", 0, 0, 288, 144)]))
  c.press(at: Point(x: 230, y: 160))
  c.dragged(to: Point(x: -58, y: -8))
  #expect(c.held.ids == ["d"])
  c.release()
  #expect(["a", "b", "d"].map { c.board.card($0)!.y } == [216, 144, 72])
}

private func twoLanes() -> Board {
  board([card("a", 24, 72), card("b", 624, 72)], [lane("l", 0, 0, 288), lane("m", 600, 0, 288)])
}

@MainActor private func places(_ c: CanvasCore) -> [String: [Double]] {
  Dictionary(uniqueKeysWithValues: c.board.lanes.map { ($0.id, [$0.x, $0.y]) } + c.board.cards.map { ($0.id, [$0.x, $0.y]) })
}

/// As input.test.ts has it for the web.
@MainActor @Test func aLaneLetGoLyingOnAnotherMovesClearOfItWithItsCardsAsOneStep() {
  let c = canvas(twoLanes())
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: Point(x: 400, y: 10))
  c.dragged(to: Point(x: 652, y: 10))
  #expect(places(c)["l"] == [552, 0], "held, it lies where it is held")
  c.release()
  #expect(places(c) == ["l": [288, 0], "m": [600, 0], "a": [312, 72], "b": [624, 72]])
  c.model.undoManager.undo()
  #expect(c.board == twoLanes())
  c.model.undoManager.redo()
  #expect(places(c) == ["l": [288, 0], "m": [600, 0], "a": [312, 72], "b": [624, 72]])
}

@MainActor @Test func aLaneLetGoOnALaneAnotherHoldsElsewhereMovesClearOfWhereThatIsDrawn() {
  let c = canvas(twoLanes())
  // the other drags "m" to 1200, which this device draws and its board does not have yet
  c.shown = { [unowned c] in
    var b = c.board
    b.lanes = b.lanes.map { $0.id == "m" ? lane("m", 1200, 0, 288) : $0 }
    return b
  }
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: Point(x: 400, y: 10))
  c.dragged(to: Point(x: 1252, y: 10))
  c.release()
  // left of there it would lie on where the board has "m"
  #expect(places(c)["l"] == [1512, 0])
  #expect(places(c)["m"] == [600, 0])
}

@MainActor @Test func aLaneOnAnotherPressedAndLetGoWhereItWasStays() {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 288), lane("m", 48, 0, 288)]))
  c.press(at: Point(x: 320, y: 10))
  c.dragged(to: Point(x: 340, y: 10))
  c.dragged(to: Point(x: 320, y: 10))
  c.release()
  #expect(places(c)["l"] == [0, 0] && places(c)["m"] == [48, 0])
}

/// Lane "l", pressed at its header's (100, 10), let go with that at `to`.
@MainActor private func drop(_ c: CanvasCore, at to: Point) {
  c.press(at: Point(x: 100, y: 10))
  c.dragged(to: to)
  c.release()
}

@MainActor @Test func aLaneDraggedStraightDownOntoAnotherMovesClearOfIt() {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 288), lane("m", 0, 960, 288)]))
  drop(c, at: Point(x: 100, y: 610))
  #expect(places(c)["l"] == [-312, 600] && places(c)["m"] == [0, 960])
}

@MainActor @Test func aLaneLetGoOnALaneAnotherMovedOnlyDownMovesClearOfWhereThatIsDrawn() {
  let c = canvas(twoLanes())
  c.shown = { [unowned c] in
    var b = c.board
    b.lanes = b.lanes.map { $0.id == "m" ? lane("m", 600, 960, 288) : $0 }
    return b
  }
  drop(c, at: Point(x: 700, y: 994))
  #expect(places(c)["l"] == [288, 984])
}

@MainActor @Test func aLaneThatMovesClearLeavesALooseCardItWasLetGoOver() {
  var b = twoLanes()
  b.cards.append(card("f", 792, 648))
  let c = canvas(b)
  drop(c, at: Point(x: 748, y: 634))
  #expect(places(c)["l"] == [648, 744] && places(c)["a"] == [672, 816] && places(c)["f"] == [792, 648])
}

@MainActor @Test func aLanesDropTellsWhereItWasLetGo() {
  let c = canvas(twoLanes())
  var told: [String] = []
  c.onDrop = { told += $0.map { "\($0.id) \($0.x),\($0.y)" } }
  drop(c, at: Point(x: 652, y: 10))
  #expect(told == ["l 552.0,0.0"], "where it was held, not where it moved clear to")
  c.model.undoManager.undo()
  // by its corner
  c.press(at: Point(x: 286, y: 718))
  c.dragged(to: Point(x: 400, y: 718))
  c.release()
  #expect(told.count == 1)
}

/// As input.test.ts has it for the web.
@MainActor @Test func aLaneWidenedByItsCornerStopsAGridShortOfTheLaneBesideItAsOneStep() {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 288), lane("m", 336, 0, 288)]))
  let sizes = { c.scene.lanes.map { [$0.w, $0.h] } }
  c.press(at: Point(x: 283, y: 715))
  c.dragged(to: Point(x: 300, y: 730))
  #expect(c.drag?.kind == .resize)
  #expect(sizes()[0] == [305, 735], "free, it is drawn under the pointer")
  c.dragged(to: Point(x: 318, y: 730))
  #expect(c.board.lane("l")!.w == 312 && sizes()[0] == [312, 735], "just past the stop")
  c.dragged(to: Point(x: 430, y: 790))
  #expect(c.board.lane("l").map { [$0.w, $0.h] } == [312, 792])
  #expect(sizes()[0] == [312, 795], "stopped beside, it still lengthens with the pointer")
  // what another is sent: the size it is drawn at
  #expect(c.floating == .resized(0, 3))
  c.release()
  #expect(sizes() == [[312, 792], [288, 720]])
  // its card went along, to the middle of what it is wide now
  #expect(places(c) == ["l": [0, 0], "m": [336, 0], "a": [36, 72]])
  c.model.undoManager.undo()
  #expect(sizes() == [[288, 720], [288, 720]])
}

@MainActor @Test func aLaneThatLiesOnAnotherIsNotChangedByATouchOfItsCornerAndCanBeMadeSmaller() {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 432), lane("m", 336, 0, 288)]))
  let sizes = { c.scene.lanes.map { [$0.w, $0.h] } }
  c.press(at: Point(x: 427, y: 715))
  c.release()
  #expect(sizes() == [[432, 720], [288, 720]])
  #expect(places(c) == ["l": [0, 0], "m": [336, 0], "a": [24, 72]])
  c.press(at: Point(x: 427, y: 715))
  c.dragged(to: Point(x: 470, y: 715))
  #expect(sizes()[0] == [432, 720], "it grows no further over the other")
  c.dragged(to: Point(x: 380, y: 600))
  c.release()
  #expect(sizes() == [[384, 600], [288, 720]])
  // its card, which stood left of its middle, went along into its column
  #expect(places(c) == ["l": [0, 0], "m": [336, 0], "a": [72, 72]])
}

@MainActor @Test func aLanesCornerStopsAtALaneAnotherHoldsWhereThatIsDrawn() {
  let c = canvas(board([card("a", 24, 72)], [lane("l", 0, 0, 288), lane("m", 600, 0, 288)]))
  c.shown = { board([card("a", 24, 72)], [lane("l", 0, 0, 288), lane("m", 336, 0, 288)]) }
  c.press(at: Point(x: 283, y: 715))
  c.dragged(to: Point(x: 430, y: 715))
  c.release()
  #expect(c.board.lane("l")!.w == 312)
}

/// As web/test/lane-column.test.ts: the cards a lane had go along as its corner is dragged across, one step with it.
@MainActor @Test(arguments: [48.0, 24, -24, -48, 264]) func aLanesCornerDraggedAcrossTakesItsCardsAlongAsOneStep(dw: Double) {
  let before = board([card("a", 24, 72), card("b", 24, 144), card("z", 1200, 72), card("n", 840, 72)], [lane("l", 0, 0, 288), lane("m", 816, 0, 288)])
  let c = canvas(before)
  func xs() -> [Double] { ["a", "b", "z", "n"].map { c.board.card($0)!.x } }
  c.press(at: Point(x: 282, y: 714))
  c.dragged(to: Point(x: 282 + dw, y: 762))
  let want = c.board.card("a")!.x
  #expect(want != 24)
  #expect(xs() == [want, want, 1200, 840])
  #expect(c.held.ids == ["l", "a", "b"])
  c.release()
  #expect(xs() == [want, want, 1200, 840])
  #expect(c.board.lane("l")!.w == max(264, 288 + dw))
  // where a card let go there lands
  #expect(c.board.lane("l")!.column(for: Rect(x: 20, y: 300, w: 240, h: 48)) == want)
  c.model.undoManager.undo()
  #expect(c.board == before)
}

/// As web/test/lane-column.test.ts: the columns are counted from where the cards stood as the drag began.
@MainActor @Test func aLaneNarrowedToOneColumnAndWidenedPastWhereItBeganInOneDragHasItsCardsUnderWhereTheyStood() {
  let c = canvas(board([card("a", 18, 72), card("p", 294, 72)], [lane("l", 0, 0, 552)]))
  c.press(at: Point(x: 546, y: 714))
  c.dragged(to: Point(x: 498, y: 714))
  #expect(c.board.cards.map(\.x) == [132, 132])
  c.dragged(to: Point(x: 570, y: 714))
  #expect(c.board.cards.map(\.x) == [24, 312])
  c.release()
  #expect(c.board.cards.map { [$0.x, $0.y] } == [[24, 72], [312, 72]])
}

// #750, point 4: the corner stops a step of the grid wider than the lane's widest card. As web/test/lane-column.test.ts.
@MainActor @Test func aLanesCornerDraggedToLessThanItsCardsStopsAGridWiderThanThemIsDrawnNoNarrowerAndStaysSoLetGo() {
  let before = board([card("a", 24, 72), card("b", 24, 144), card("z", 1200, 72), card("n", 840, 72)], [lane("l", 0, 0, 288), lane("m", 816, 0, 288)])
  let c = canvas(before)
  func xs() -> [Double] { ["a", "b", "z", "n"].map { c.board.card($0)!.x } }
  c.press(at: Point(x: 282, y: 714))
  for x in [200.0, 30, -400] {
    c.dragged(to: Point(x: x, y: 714))
    #expect(c.board.lane("l").map { [$0.w, $0.h] } == [264, 720] && c.scene.lanes[0].w == 264 && xs() == [12, 12, 1200, 840], "dragged to \(x)")
  }
  c.release()
  #expect(c.board.lane("l").map { [$0.w, $0.h] } == [264, 720] && xs() == [12, 12, 1200, 840])
  let resized = c.board
  c.model.undoManager.undo()
  #expect(c.board == before)
  c.model.undoManager.redo()
  #expect(c.board == resized)
}

@MainActor @Test func anEmptyLanesCornerIsDraggedAsSmallAsALaneMayBeALooseCardBesideIt() {
  let c = canvas(board([card("z", 312, 72)], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 282, y: 714))
  c.dragged(to: Point(x: 10, y: 10))
  c.release()
  #expect(c.board.lane("l").map { [$0.w, $0.h] } == [96, 96] && c.board.cards.map(\.x) == [312])
}

@MainActor @Test func aLanesCornerDraggedToLessThanItsCardsStopsWhereTheCardAnotherHoldsEndsWhichStays() {
  let c = canvas(board([card("a", 24, 72), card("b", 24, 144)], [lane("l", 0, 0, 288)]))
  c.taken = { ["b"] }
  c.press(at: Point(x: 282, y: 714))
  c.dragged(to: Point(x: 30, y: 714))
  #expect(c.board.lane("l")!.w == 264 && c.scene.lanes[0].w == 264 && c.board.cards.map(\.x) == [12, 24])
  c.release()
  #expect(c.board.lane("l")!.w == 264 && c.board.cards.map(\.x) == [12, 24])
}

@MainActor @Test func aCardAnotherAddsToAnEmptyLaneMadeNarrowerThanItMovesNothingAsItComesAndTheLaneTakesItInAtTheCornersNextMove() {
  let c = canvas(board([], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 282, y: 714))
  c.dragged(to: Point(x: 100, y: 714))
  #expect(c.board.lane("l")!.w == 96)
  // where the other, who sees the lane 96 wide, has it: about the lane's middle
  var start = c.model.start!, now = c.board
  start.cards = [card("t", -72, 72)]
  now.cards = start.cards
  c.model.goOn(from: start, now)
  #expect(c.board.lane("l")!.w == 96 && c.board.cards.map(\.x) == [-72], "as it comes")
  c.dragged(to: Point(x: 101, y: 714))
  #expect(c.board.lane("l")!.w == 264 && c.board.cards.map(\.x) == [12], "at the next move")
  c.release()
  #expect(c.board.lane("l").map { [$0.w, $0.h] } == [264, 720] && c.board.cards.map { [$0.x, $0.y] } == [[12, 72]])
}

@MainActor @Test func aLaneNarrowerThanItsCardsAlreadyMovesNothingAsItsCornerIsTakenIsMadeNoNarrowerAndWiderHasThemInItsColumn() {
  let before = board([card("a", -24, 72), card("b", -24, 144)], [lane("l", 0, 0, 192)])
  let c = canvas(before)
  c.press(at: Point(x: 186, y: 714))
  #expect(c.board == before, "taken")
  c.dragged(to: Point(x: 188, y: 714))
  #expect(c.board == before, "moved a little")
  c.dragged(to: Point(x: 20, y: 714))
  #expect(c.board == before && c.scene.lanes[0].w == 192, "no narrower")
  c.dragged(to: Point(x: 282, y: 714))
  c.release()
  #expect(c.board.lane("l").map { [$0.w, $0.h] } == [288, 720] && c.board.cards.map { [$0.x, $0.y] } == [[24, 72], [24, 144]])
  c.model.undoManager.undo()
  #expect(c.board == before)
}

@MainActor @Test func aLanesCornerDraggedDownAloneMovesNoneOfItsCards() {
  let c = canvas(board([card("a", 24, 72), card("b", 36, 144)], [lane("l", 0, 0, 288)]))
  c.press(at: Point(x: 282, y: 714))
  c.dragged(to: Point(x: 286, y: 810))
  c.release()
  #expect(["a", "b"].map { c.board.card($0)!.x } == [24, 36])
  #expect(c.board.lane("l")!.h == 816)
}

@MainActor @Test func aLanesCornerDraggedAcrossLeavesTheCardAnotherHoldsWhereItIs() {
  let c = canvas(board([card("a", 24, 72), card("b", 24, 144)], [lane("l", 0, 0, 288)]))
  c.taken = { ["b"] }
  c.press(at: Point(x: 282, y: 714))
  c.dragged(to: Point(x: 330, y: 714))
  #expect(c.held.ids == ["l", "a"])
  c.release()
  #expect(["a", "b"].map { c.board.card($0)!.x } == [48, 24])
}

@MainActor @Test func escDuringADragPutsBackWhatItMoved() {
  let c = canvas(board([card("a", 0, 0), card("b", 600, 0)], [lane("l", 960, 0, 288)]))
  let was = c.board
  for p in [Point(x: 10, y: 10), Point(x: 1000, y: 10), Point(x: 1243, y: 715)] {
    c.press(at: p)
    c.dragged(to: Point(x: p.x + 96, y: p.y + 96))
    #expect(c.board != was)
    c.key(code: 53, chars: "\u{1b}")
    #expect(c.drag == nil && c.held == Grip() && c.raised.isEmpty && c.board == was)
    c.release()
    #expect(c.board == was && !c.model.undoManager.canUndo)
  }
  // a box goes back to what was selected before it
  c.selection = ["b"]
  c.press(at: Point(x: 0, y: 200), shift: true)
  c.dragged(to: Point(x: 310, y: 10))
  c.key(code: 53, chars: "\u{1b}")
  #expect(c.drag == nil && c.marquee == nil && c.selection == ["b"])
  // a press that has not moved is no drag yet: Esc deselects, as ever
  c.press(at: Point(x: 10, y: 10))
  c.key(code: 53, chars: "\u{1b}")
  #expect(c.drag != nil && c.selection.isEmpty)
}

@MainActor @Test func aClickOnWhatAnotherHoldsSelectsNothing() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0)], [lane("l", 960, 0, 288)]))
  c.taken = { ["a", "l"] }
  for p in [Point(x: 10, y: 10), Point(x: 1000, y: 10)] {
    c.selection = ["b"]
    c.press(at: p, shift: true)
    #expect(c.selection == ["b"], "a shift-click adds and drops, so it leaves the rest")
    c.press(at: p)
    #expect(c.selection.isEmpty)
    c.key(code: 51, chars: "\u{7f}")
    #expect(c.board.card("b") != nil)
  }
}

@MainActor @Test func theViewFollowsACardThatRestsOutOfSightAfterADrop() {
  let c = canvas(board([card("a", 24, 72), card("d", 600, 600)], [lane("l", 0, 0, 288)]))
  // the lane's top and its stack's end lie above the window
  let area = Rect(x: -100, y: 400, w: 1000, h: 600)
  var went: [Vector] = []
  c.onDrop = { went.append(c.followDropShift($0, in: area, zoom: 1)) }
  c.press(at: Point(x: 620, y: 618))
  c.dragged(to: Point(x: 50, y: 600))
  c.release()
  #expect(c.board.card("d").map { ($0.x, $0.y) }! == (24, 144))
  #expect(went == [Vector(dx: 0, dy: 272)], "up to 16 above it")
  // one that rests where it was let go moves nothing
  c.press(at: Point(x: 50, y: 160))
  c.dragged(to: Point(x: 650, y: 700))
  c.release()
  #expect(went.last == Vector())
}

@MainActor @Test func aMenuOnACardIsAboutItAloneUnlessItIsSelectedAndLeavesTheSelection() {
  let c = canvas(board([card("a", 0, 0), card("b", 300, 0), card("d", 600, 0)], [lane("l", 0, 600)]))
  c.selection = ["a", "l"]
  #expect(c.meant(by: "a") == ["a", "l"] && c.meant(by: "b") == ["b"])
  c.setColor(3, of: ["b"])
  #expect(c.board.cards.map(\.color) == [1, 3, 1])
  #expect(c.copy(["b"], board: "B")?.cards.map(\.id) == ["b"])
  c.delete(["b"])
  #expect(c.board.cards.map(\.id) == ["a", "d"] && c.selection == ["a", "l"])
  // someone took it while the menu was open
  c.taken = { ["d"] }
  c.setColor(4, of: ["d"])
  c.delete(["d"])
  #expect(c.board.card("d")?.color == 1)
}
