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

private func covering(_ b: Board) -> Int {
  let r = b.cards.map { $0.rect(height: 48) }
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

/// In a lane of two columns, the one in the middle of the view takes it at its end.
@MainActor @Test(arguments: centres) func aNewCardInALaneGoesToTheEndOfItsColumn(c: Point) {
  let l = lane("l", snap(c.x) - 432, snap(c.y) - 360, 576, 720)
  let b = made(1, on: board([], [l]), near: c)
  #expect(b.cards.map { [$0.x, $0.y] } == [[l.x + 312, l.y + Metrics.laneHeader + Metrics.grid]])
}
