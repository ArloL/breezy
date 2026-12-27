import Testing
@testable import BreezyKit

@MainActor private func canvas(_ b: Board) -> CanvasCore {
  let c = CanvasCore(model: BoardModel(board: b))
  c.heightOf = h48
  return c
}

/// F8: the card Find turned over stayed so. `byHand`: the card its person had turned before; as web/test/found.test.ts.
@MainActor @Test(arguments: [nil, "a", "b"] as [String?], [true, false]) func findClosedTurnsBackWhatItTurnedAndLeavesWhatWasTurnedByHand(byHand: String?, back: Bool) {
  let c = canvas(board([card("a", 0, 0), card("b", 600, 0)]))
  c.turn(byHand)
  c.turnForFind("b", back: back)
  #expect(c.turned == (back ? "b" : byHand == "b" ? nil : byHand))
  c.endFind()
  #expect(c.turned == byHand)
}

@MainActor @Test func findClosedNamesTheCardItTurnedBackForItsFrontToShow() {
  let c = canvas(board([card("a", 0, 0), card("b", 600, 0)]))
  c.turnForFind("a", back: true)
  c.turnForFind("b", back: true)
  #expect(c.endFind() == "b" && c.turned == nil)
  #expect(c.endFind() == nil, "closed again")
}

@MainActor @Test func aCardFindTurnedStaysAsItIsOnceWrittenOnOrTurnedByHand() {
  let c = canvas(board([card("a", 0, 0), card("b", 600, 0)]))
  c.turnForFind("a", back: true)
  c.keepTurned()
  c.endFind()
  #expect(c.turned == "a", "written on")
  c.turnForFind("b", back: true)
  c.turn("a")
  c.endFind()
  #expect(c.turned == "a", "turned by hand")
  c.turnForFind("b", back: true)
  c.press(at: Point(x: 0, y: 2000))
  c.release()
  c.endFind()
  #expect(c.turned == nil, "the board clicked")
}

@MainActor @Test func findClosedTurnsNoCardThatIsGone() {
  let c = canvas(board([card("a", 0, 0), card("b", 600, 0)]))
  c.turn("a")
  c.turnForFind("b", back: true)
  c.model.update { $0.remove(["a"]) }
  c.endFind()
  #expect(c.turned == nil)
}
