import Foundation
import Testing
@testable import BreezyKit

/// As web/test/copy-beside.test.ts's, whose cases these are.
struct CopyBeside: Decodable, Sendable, CustomTestStringConvertible {
  struct Place: Decodable, Sendable {
    var x, y: Double, text: String
    init(from d: any Decoder) throws {
      var c = try d.unkeyedContainer()
      (x, y, text) = (try c.decode(Double.self), try c.decode(Double.self), try c.decode(String.self))
    }
  }

  var name: String
  var cards: [String: Place]
  var lanes: [[Double]]?
  /// What the other changed, beside the text.
  var theirs: [String: JSONValue]?
  /// What else came with it, after it.
  var others: [String: Place]?
  var want: [Double]
  var column: [String]?
  var testDescription: String { name }

  static let all = try! JSONDecoder().decode([CopyBeside].self, from: fixture("copy-beside.json"))
  static func list(_ c: [String: Place]?) -> [Card] { (c ?? [:]).map { Card(id: $0, x: $1.x, y: $1.y, w: 240, text: $1.text, color: 1) } }
}

@Test(arguments: CopyBeside.all) func theCopyOfACardTwoChangedLiesBesideIt(_ c: CopyBeside) {
  let s = Store()
  let lanes = (c.lanes ?? []).enumerated().map { i, l in Lane(id: "l\(i)", x: l[0], y: l[1], w: l[2], h: l[3], title: "") }
  let id = s.createBoard(title: "Trip", contents: Board(cards: CopyBeside.list(c.cards), lanes: lanes))
  settle(s)
  s.apply(["a": .fields(["text": .string("mine")])])
  var theirs = s.state.records["a"]!.base!
  theirs["text"] = .string("theirs")
  for (k, v) in c.theirs ?? [:] { theirs[k] = v }
  if theirs.deleted { theirs = .marker("card") }
  s.merge([Incoming(id: "a", version: 2, record: theirs)] + CopyBeside.list(c.others).map { Incoming(id: $0.id, version: 2, record: Records.card($0, board: id, order: "Z")) })
  var b = s.board(id)
  let copy = b.cards.first { $0.text == "mine" }!
  #expect([copy.x, copy.y] == c.want)
  guard let column = c.column else { return }
  b.gravity { _ in 48 }
  #expect(b.cards.sorted { $0.y < $1.y }.map(\.text) == column)
}

@Test func twoCopiesOfOneCardLieClearOfEachOther() {
  let s = Store()
  let id = s.createBoard(title: "Trip", contents: board([card("a", 0, 0, "x")]))
  settle(s)
  for (i, text) in ["one", "two"].enumerated() {
    s.apply(["a": .fields(["text": .string(text)])])
    var theirs = s.state.records["a"]!.base!
    theirs["text"] = .string("theirs \(i)")
    s.merge([Incoming(id: "a", version: i + 2, record: theirs)])
  }
  #expect(s.board(id).cards.map { "\($0.text) \(Int($0.x)) \(Int($0.y))" }.sorted() == ["one 264 0", "theirs 1 0 0", "two 264 -72"])
}
