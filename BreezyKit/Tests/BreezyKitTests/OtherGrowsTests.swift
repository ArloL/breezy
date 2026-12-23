import Foundation
import Testing
@testable import BreezyKit

/// As web/test/other-grows.test.ts's, whose cases these are.
private struct OtherGrows: Decodable, CustomTestStringConvertible {
  var name: String
  var lane: [Double]
  var cards: [String: [Double]]
  var tall: [String: Int]
  var held: [String]?
  var want: [String: Double]
  var h: Double
  var testDescription: String { name }
}

@Test(arguments: try JSONDecoder().decode([OtherGrows].self, from: fixture("other-grows.json")))
private func whatStandsBelowACardAnotherIsWritingInMakesRoomForItOnTheScreenAlone(c: OtherGrows) {
  var b = board(c.cards.sorted { $0.key < $1.key }.map { card($0.key, $0.value[0], $0.value[1]) }, [lane("l", 0, 0, c.lane[0], c.lane[1])])
  let was = b, lines = c.cards.mapValues { $0[2] }
  b.makeRoom(c.tall.mapValues { Double(24 * (1 + $0)) }, heightOf: { 24 * (1 + lines[$0]!) }, held: Set(c.held ?? []))
  #expect(Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, $0.y) }) == c.want)
  #expect(b.lanes[0].h == c.h)
  #expect(b.cards.map(\.x) == was.cards.map(\.x))
}
