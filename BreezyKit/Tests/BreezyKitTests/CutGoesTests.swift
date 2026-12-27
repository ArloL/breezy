import Foundation
import Testing
@testable import BreezyKit

/// As web/test/cut-goes.test.ts's, whose cases these are.
private struct CutGoes: Decodable, CustomTestStringConvertible {
  let name: String, clip: [String], click: [Double]?, wide: Double?, gone: [String]?, moved: [String: [Double]]?
  let times: Int?, from: String?, undone: Bool?, want: [String: [Double]]
  var testDescription: String { name }
  static let all = try! JSONDecoder().decode([CutGoes].self, from: fixture("cut-goes.json"))
}

/// Lane l with a, b and c, lane m with p and q, and f loose.
private func before(_ wide: Double = 288) -> Board {
  var b = board(
    [("a", 24, 72), ("b", 24, 144), ("c", 24, 216), ("p", 432, 72), ("q", 432, 144), ("f", 1008, 24)].map { card($0, $1, $2) },
    [lane("l", 0, 0, 288), lane("m", 408, 0, wide)])
  b.gravity(h48)
  return b
}

@Test(arguments: CutGoes.all) private func cardsCutGoByTheClickSince(c: CutGoes) {
  var b = before(c.wide ?? 288)
  let clip = b.clip(board: c.from ?? "B", ids: Set(c.clip), heightOf: h48)!
  if c.undone != true { b.remove(Set(c.clip)) }
  b.gravity(h48)
  let click = c.click.map { k in b.clicked(Point(x: k[0], y: k[1]), on: b.cards.first { $0.rect(height: 48).contains(k[0], k[1]) }?.id, heightOf: h48) }
  b.remove(Set(c.gone ?? []))
  for i in b.cards.indices { if let to = c.moved?[b.cards[i].id] { (b.cards[i].x, b.cards[i].y) = (to[0], to[1]) } }
  b.gravity(h48)
  var ids: [String] = []
  for _ in 0..<(c.times ?? 1) { ids = b.paste(clip, board: "B", centre: Point(x: 3000, y: 3000), click: click, heightOf: h48) }
  for (id, want) in c.want {
    let at = b.card(clip.cards.firstIndex { $0.id == id }.map { ids[$0] } ?? id)!
    #expect([at.x, at.y] == want, "\(id)")
  }
}

/// A window on `m`, the app's `cut` shared, and a point of it clicked.
@MainActor private func window(_ m: BoardModel, _ id: String, _ cut: LastCut) -> CanvasCore {
  let c = CanvasCore(model: m)
  c.heightOf = h48
  c.lastCut = cut
  c.boardID = { id }
  return c
}

extension CanvasCore {
  fileprivate func click(_ x: Double, _ y: Double, shift: Bool = false) {
    press(at: Point(x: x, y: y), shift: shift)
    release()
  }

  fileprivate func pasted(_ clip: Clip, _ id: String = "B") -> [Double] {
    paste(clip, board: id, centre: Point(x: 3000, y: 3000))
    let c = board.card(selection.first!)!
    return [c.x, c.y]
  }
}

@MainActor private func cut() -> (CanvasCore, Clip) {
  let c = window(BoardModel(board: before()), "B", LastCut())
  c.selection = ["a"]
  return (c, c.cutSelection(board: "B")!)
}

private let end: [Double] = [432, 216], below: [Double] = [432, 144], home: [Double] = [24, 72]

@MainActor @Test func theLastClickSinceTheCutCountsAndIsOneStepToUndo() {
  let (c, clip) = cut(), was = c.board
  c.click(500, 90)
  c.click(500, 600)
  #expect(c.pasted(clip) == end)
  c.model.undoManager.undo()
  #expect(c.board == was)
  c.click(500, 90, shift: true)
  #expect(c.pasted(clip) == below)
  c.model.undoManager.undo()
  c.click(500, 20)
  #expect(c.pasted(clip) == end, "a header")
}

@MainActor @Test func aClickBeforeTheCutADragAndAPressCalledOffAreNone() {
  let early = window(BoardModel(board: before()), "B", LastCut())
  early.click(500, 600)
  early.selection = ["a"]
  #expect(early.pasted(early.cutSelection(board: "B")!) == home)

  let (box, one) = cut()
  box.press(at: Point(x: 500, y: 600))
  box.dragged(to: Point(x: 520, y: 640))
  box.release()
  #expect(box.pasted(one) == home, "a box drawn")

  let (off, two) = cut()
  off.press(at: Point(x: 500, y: 90))
  off.cancel()
  #expect(off.pasted(two) == home, "called off")
}

@MainActor @Test(arguments: [1.0, 3, 20]) func aBoxLetGoWithinTheSlopOfItsPressIsAClickToo(slip: Double) {
  let (c, clip) = cut()
  c.press(at: Point(x: 500, y: 600))
  c.dragged(to: Point(x: 500 + slip, y: 600))
  c.release()
  #expect(c.pasted(clip) == (slip <= 3 ? end : home))
}

@MainActor @Test func aCopyAndAnotherAppsTextGoWhereTheyWentBefore() {
  let (c, clip) = cut()
  c.selection = ["b"]
  let copy = c.copySelection(board: "B")!
  c.click(500, 600)
  #expect(c.pasted(copy) == [24, 144], "below its original")
  #expect(c.pasted(clip) == home, "what was cut before the copy has no click")

  let (clicked, _) = cut(), (not, _) = cut()
  clicked.click(500, 600)
  for x in [clicked, not] { x.paste(text: "Milk", board: "B", centre: Point(x: 2000, y: 1000)) }
  func at(_ c: CanvasCore) -> [Double] { c.board.card(c.selection.first!).map { [$0.x, $0.y] }! }
  #expect(at(clicked) == at(not))
}

@MainActor @Test func aClickCountsOnTheBoardItWasOnInAnyWindow() {
  let (c, clip) = cut()
  c.click(500, 90)
  var b = before()
  b.remove(["a"])
  let other = window(BoardModel(board: b), "other", c.lastCut)
  #expect(other.pasted(clip, "other") != below, "clicked on the first board only")
  other.model.undoManager.undo()
  other.click(500, 600)
  #expect(other.pasted(clip, "other") == end)
  // the first board in a second window, as after it was closed and opened again
  #expect(window(c.model, "B", c.lastCut).pasted(clip) == below)
}
