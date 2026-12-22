import Foundation
import Testing
@testable import BreezyKit

@Test func aBoardOpensWithItsMiddleWhereItWasLeft() {
  let near = Rect(x: 600, y: 480, w: 240, h: 96)
  let cases: [(String, Place, w: Double, h: Double, Rect?)] = [
    ("the same window", Place(x: 700, y: 500, zoom: 1), 1200, 800, Rect(x: 100, y: 100, w: 1200, h: 800)),
    ("a smaller window", Place(x: 700, y: 500, zoom: 0.5), 400, 800, Rect(x: 300, y: -300, w: 800, h: 1600)),
    ("past the greatest zoom", Place(x: 700, y: 500, zoom: 2.5), 400, 400, Rect(x: 600, y: 400, w: 200, h: 200)),
    ("a card just in sight", Place(x: 501, y: 500, zoom: 1), 200, 200, Rect(x: 401, y: 400, w: 200, h: 200)),
    ("a card just out of sight", Place(x: 500, y: 500, zoom: 1), 200, 200, nil),
  ]
  for (name, place, w, h, want) in cases { #expect(place.shown(w: w, h: h, items: [near])?.rect == want, "\(name)") }
  #expect(Place(x: 0, y: 0, zoom: 1).shown(w: 1200, h: 800, items: []) == nil)
}

@Test func placesAreReadBackFromTheirFile() throws {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  defer { try? FileManager.default.removeItem(at: dir) }
  let file = dir.appendingPathComponent("places.plist"), left = Place(x: 700, y: -500, zoom: 0.75)
  var places = Places(file: file)
  #expect(places["a"] == nil)
  places["a"] = left
  #expect(Places(file: file)["a"] == left)
}
