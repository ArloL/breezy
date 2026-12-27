import Foundation
import Testing
@testable import BreezyKit

/// As web/test/several-into-lane.test.ts's, whose cases these are.
struct Several: Decodable, CustomTestStringConvertible {
  var name: String, lanes: [[Double]], cards: [String: [Double]], pick: [String], alt: Bool?, by: String, to: [Double]
  var held: [String: Double], want: [String: [Double]], h: [Double]
  var testDescription: String { name }
}

@MainActor @Test(arguments: try JSONDecoder().decode([Several].self, from: fixture("several-into-lane.json")))
func whatIsHeldAboveOrBelowTheCardOneHoldsGoesIntoItsLaneWithIt(c: Several) {
  let was = board(c.cards.sorted { $0.key < $1.key }.map { card($0, $1[0], $1[1]) },
                  c.lanes.enumerated().map { lane("l\($0)", $1[0], $1[1], $1[2], $1[3]) })
  let core = CanvasCore(model: BoardModel(board: was)), at = c.cards[c.by]!
  let height: HeightOf = { c.cards[$0].flatMap { $0.count > 2 ? $0[2] : nil } ?? 48 }
  func places() -> [String: [Double]] { Dictionary(uniqueKeysWithValues: core.board.cards.map { ($0.id, [$0.x, $0.y]) }) }
  core.heightOf = height
  core.selection = Set(c.pick)
  core.press(at: Point(x: at[0] + 100, y: at[1] + 20), option: c.alt == true)
  core.dragged(to: Point(x: c.to[0] + 100, y: c.to[1] + 20))
  let held = core.held.ids
  #expect(places().filter { !held.contains($0.key) }.mapValues { $0[1] } == c.held)
  core.release()
  #expect(places() == c.want)
  #expect(core.board.lanes.map(\.h) == c.h)
  var again = core.board
  again.gravity(height)
  #expect(again == core.board, "stacked again, as on the other device")
  core.model.undoManager.undo()
  #expect(core.board == was, "one undo step")
  #expect(!core.model.undoManager.canUndo)
}
