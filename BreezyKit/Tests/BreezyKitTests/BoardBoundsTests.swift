import Foundation
import Testing
@testable import BreezyKit

private struct BoardCases: Decodable {
  struct Extent: Decodable { var name: String; var rects: [[Double]]; var extent: [Double] }
  var extent: [Extent]
}

private func rect(_ v: [Double]) -> Rect { Rect(x: v[0], y: v[1], w: v[2], h: v[3]) }

@Test func cardsAndLanesSpanWhatTheWebsDo() throws {
  let c = try JSONDecoder().decode(BoardCases.self, from: fixture("board.json"))
  for e in c.extent { #expect(BoardBounds.extent(e.rects.map(rect)) == rect(e.extent), "\(e.name)") }
}

/// The owner's other Mac on 2612.0.270: a view of 1495 × 866 at 25 % over one lane and a few cards.
private let content = Rect(x: 336, y: 72, w: 998, h: 1032), view = (w: 1495.0, h: 866.0), least = 0.25

@Test func theBoardIsItsCardsAndAViewRoundThemWhateverTheViewShowed() {
  let m = BoardBounds.margin(w: view.w, h: view.h, leastZoom: least)
  #expect(m == 5980)
  #expect(BoardBounds.board(content, margin: m) == Rect(x: 336 - 5980, y: 72 - 5980, w: 998 + 11960, h: 1032 + 11960))
  // what shows inside it changes nothing: a rest, a pan and a zoom leave the board, and so its scrollers, as they were
  #expect(BoardBounds.board(content, margin: m, shown: Rect(x: -2000, y: -1500, w: 5980, h: 3464)) == BoardBounds.board(content, margin: m))
}

@Test func noEdgeIsNearAViewThatShowsItsCards() {
  // AppKit puts a flick let go within some 500 view pt of a document's edge on the edge at once, coasts from 1,000, and
  // ends no scroll whose bounce stopped short of it
  let m = BoardBounds.margin(w: view.w, h: view.h, leastZoom: least)
  let b = BoardBounds.board(content, margin: m)
  func gap(_ x: Double, _ y: Double, _ z: Double) -> Double {
    [x - b.x, y - b.y, b.x + b.w - x - view.w / z, b.y + b.h - y - view.h / z].min()! * z
  }
  for z in [0.25, 0.3, 0.4, 1, 2] {
    let w = view.w / z, h = view.h / z
    // the views furthest out that still show the content's corner are inside the board
    #expect(gap(content.x - w, content.y - h, z) >= 0 && gap(content.x + content.w, content.y + content.h, z) >= 0, "at \(z)")
    // and one with the cards in its middle is half a view from every edge: 747 pt at 25 %, where it was 17
    #expect(gap(content.x + content.w / 2 - w / 2, content.y + content.h / 2 - h / 2, z) >= 700, "at \(z)")
  }
  // the view never holds the board, so that a knob is never as long as its track
  #expect(b.w >= 2 * view.w / least && b.h >= 2 * view.h / least)
}

@Test func aViewLeftPastTheBoardIsTakenIn() {
  // its card undone or moved away by another device: the board reaches it until its cards next change, no jump back
  let far = Rect(x: -20000, y: 0, w: 1495, h: 866)
  let b = BoardBounds.board(content, margin: 5980, shown: far)
  #expect(b.x == -20000 && b.x + b.w == 336 + 998 + 5980)
}

@Test func theBoardAsDrawnCoversItsReachInWholePoints() {
  #expect(Rect(x: 1646, y: -428.4, w: 1600, h: 1066.6666666666667).outward == Rect(x: 1646, y: -429, w: 1600, h: 1068))
  #expect(Rect(x: -1194, y: -1194, w: 2388, h: 2388).outward == Rect(x: -1194, y: -1194, w: 2388, h: 2388))
  // taken in at a fractional top, the board's bottom stays: -1196.3 + 3110.3 is 1914.0000000000002, which grew it 1 pt
  let shown = Rect(x: -1194, y: -1196.3, w: 1358.5, h: 941.9)
  #expect(Rect(x: -1194, y: -1194, w: 3156, h: 3108).union(shown).outward == Rect(x: -1194, y: -1194 - 3, w: 3156, h: 3111))
}
