import Foundation
import Testing
@testable import BreezyKit

/// As web/test/clear-of-other.test.ts's, whose cases these are.
private struct ClearOfOther: Decodable {
  struct Copy: Decodable, CustomTestStringConvertible {
    var name: String
    var cards: [String: [Double]]
    var live: [String: LiveFields]
    var copy: [String]?
    var cut: Bool?
    var elsewhere: [Double]?
    var want: [Double]
    var testDescription: String { name }
  }

  struct Room: Decodable, CustomTestStringConvertible {
    var name: String
    var lane: [Double]
    var cards: [String: [Double]]
    var live: [String: LiveFields]
    var want: [String: Double]
    var h: Double
    var testDescription: String { name }
  }

  struct Drop: Decodable, CustomTestStringConvertible {
    var name: String
    var lanes: [[Double]]
    var cards: [String: [Double]]
    var live: [String: LiveFields]
    var drag: [JSONValue]
    var want: [String: [Double]]
    var h: [Double]
    var testDescription: String { name }
  }

  var copies: [Copy]
  var room: [Room]
  var drops: [Drop]
  static let all = try! JSONDecoder().decode(ClearOfOther.self, from: fixture("clear-of-other.json"))
}

private func text(_ id: String, _ lines: Double) -> String { ([id] + Array(repeating: "more", count: Int(lines) - 1)).joined(separator: "\n") }
private func height(_ c: Card) -> Double { Double(24 * (1 + c.text.split(separator: "\n", omittingEmptySubsequences: false).count)) }

/// A core that measures as the Mac's view does: heights in a dictionary, filled as the board changes, 48 for a card it
/// does not know.
@MainActor private func core(_ cards: [String: [Double]], _ lanes: [Lane] = []) -> CanvasCore {
  let m = BoardModel(board: board(cards.sorted { $0.key < $1.key }.map { card($0.key, $0.value[0], $0.value[1], text($0.key, $0.value[2])) }, lanes))
  let c = CanvasCore(model: m)
  var heights: [String: Double] = [:]
  func measure() { heights = Dictionary(uniqueKeysWithValues: m.board.cards.map { ($0.id, height($0)) }) }
  measure()
  m.onChange = { _ in measure() }
  c.heightOf = { heights[$0] ?? 48 }
  c.tallOf = height
  return c
}

@MainActor @Test(arguments: ClearOfOther.all.copies)
private func aCopyKeepsClearOfWhatAnotherHasNotFinished(c: ClearOfOther.Copy) {
  let core = core(c.cards)
  core.selection = Set(c.copy ?? [])
  var clip = c.cut == true ? core.cutSelection(board: "B") : core.copySelection(board: "B")
  if c.elsewhere != nil { clip = Clip(board: "other", cards: [ClipCard(id: "k", x: 0, y: 0, w: 240, h: 48, text: "k", color: 1, notes: nil)]) }
  let was = core.board
  core.overlay = { c.live }
  let at = c.elsewhere ?? [0, 0]
  core.paste(clip!, board: "B", centre: Point(x: at[0], y: at[1]))
  let copy = core.board.card(core.selection.first!)!
  #expect([copy.x, copy.y] == c.want)
  #expect(core.board.cards.filter { $0.id != copy.id } == was.cards, "nothing else is changed")
  // one step
  core.model.undoManager.undo()
  #expect(core.board == was)
}

@MainActor @Test(arguments: ClearOfOther.all.room)
private func whatAnotherIsMakingOrMovingInALaneHasItsRoomOnTheScreenAlone(c: ClearOfOther.Room) {
  let core = core(c.cards, [lane("l", 0, 0, c.lane[0], c.lane[1])]), was = core.board
  core.overlay = { c.live }
  let drawn = core.drawn()
  #expect(Dictionary(uniqueKeysWithValues: drawn.cards.map { ($0.id, $0.y) }) == c.want)
  #expect(drawn.lanes[0].h == c.h)
  #expect(core.board == was, "drawn only")
  #expect(!core.model.undoManager.canUndo)
}

@MainActor @Test(arguments: ClearOfOther.all.drops)
private func aCardLandsWhereItIsLetGoAmongWhatIsDrawnAndAllElseIsAsStored(c: ClearOfOther.Drop) {
  let core = core(c.cards, c.lanes.enumerated().map { lane("l\($0)", $1[0], $1[1], $1[2], $1[3]) }), was = core.board
  core.overlay = { c.live }
  let from = core.drawn().card(c.drag[0].string!)!, x = c.drag[1].number!, y = c.drag[2].number!
  core.press(at: Point(x: from.x + 10, y: from.y + 10))
  core.dragged(to: Point(x: (from.x + x) / 2, y: (from.y + y) / 2))
  core.dragged(to: Point(x: x + 10, y: y + 10))
  core.release()
  #expect(Dictionary(uniqueKeysWithValues: core.board.cards.map { ($0.id, [$0.x, $0.y]) }) == c.want)
  #expect(core.board.lanes.map(\.h) == c.h)
  // one step
  core.model.undoManager.undo()
  #expect(core.board == was)
}
