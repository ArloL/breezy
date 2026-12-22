import Foundation
import Testing
@testable import BreezyKit

/// As web/test/live-lane.test.ts's, whose cases these are.
private struct LiveLane: Decodable, CustomTestStringConvertible {
  var name: String
  var write: String?
  var lines: Int?
  var drag: Double?
  var dragged: Double?
  var tied: Bool?
  var theirs: [String: [Double]?]
  var want: [String: Double]
  var after: [String: Double]?
  var undone: [String: Double]?
  var testDescription: String { name }
}

private func words(_ id: String, _ lines: Int = 1) -> String { ([id] + Array(repeating: "more", count: lines - 1)).joined(separator: "\n") }
private func heights(_ b: Board) -> HeightOf {
  let h = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(24 * (1 + $0.text.split(separator: "\n").count))) })
  return { h[$0] ?? 48 }
}

@MainActor @Test(arguments: try JSONDecoder().decode([LiveLane].self, from: fixture("live-lane.json")))
private func whatAnotherDeviceDoesInALaneWhileACardThereIsWrittenOrHeldShows(c: LiveLane) {
  let store = Store()
  let id = store.createBoard(title: "B", contents: board(
    ["a", "b", "c", "d", "e"].enumerated().map { card($1, 24, 72 + 72 * Double($0), $1) }, [lane("l", 0, 0, 288)]))
  settle(store)
  let model = BoardModel(board: store.board(id)), binding = BoardBinding(id: id, model: model, store: store) { _, _ in }
  let restack = { (b: inout Board) in b.gravity(heights(b)) }
  binding.restack = restack
  let canvas = CanvasCore(model: model)
  var measured = heights(model.board)
  model.onChange = { [unowned model] _ in measured = heights(model.board) }
  canvas.heightOf = { measured($0) }
  if let y = c.dragged {
    model.perform("Move") {
      $0.cards[$0.cardIndex("e")!].y = y
      restack(&$0)
    }
    binding.flush()
    settle(store)
  }
  let before = store.board(id)
  var open = c.write
  binding.editing = { open }

  if c.write == "n" {
    model.begin()
    model.update { b in
      open = b.addCard(x: 24, y: 200)
      b.gravity(heights(b))
    }
  } else if c.write != nil {
    model.begin()
  }
  let written = open
  if let written {
    model.update {
      $0.setText(written, words("typed", c.lines ?? 1))
      $0.gravity(heights($0))
    }
  } else {
    canvas.press(at: Point(x: 144, y: 384))
    canvas.dragged(to: Point(x: 144, y: 384 + c.drag!))
  }
  // as after a pause
  binding.flush()
  #expect(ys(store.board(id), "a", "b", "d") == ys(before, "a", "b", "d"), "written before the end")

  if c.theirs["n"] != nil { settle(store) }
  // typed since, and not written yet
  if let written { model.update { $0.setText(written, words("typed", c.lines ?? 1) + ",") } }
  store.merge(c.theirs.map { n, at in
    let i = n == "n" ? written! : n
    guard let at else { return Incoming(id: i, version: 9, record: .marker("card")) }
    guard var r = store.state.records[i]?.base else {
      return Incoming(id: i, version: 9, record: Records.card(card(i, i == "far" ? 960 : 24, at[0], i), board: id, order: c.tied == true ? store.orders(of: id)[open!]! : "z\(i)"))
    }
    r["pos"] = Records.pair(24, at[0])
    if at.count > 1 { r["text"] = .string(words(i, Int(at[1]))) }
    return Incoming(id: i, version: 9, record: r)
  })
  if c.tied == true { binding.taken = { Set(c.theirs.keys) } }
  binding.pull()
  func places(_ b: Board) -> [String: Double] {
    Dictionary(uniqueKeysWithValues: b.cards.filter { $0.id != "far" }.map { ($0.id == written ? c.write! : $0.id, $0.y) })
  }
  #expect(places(model.board) == c.want, "while it goes on")
  #expect(model.inGesture)
  if c.theirs["far"] != nil { #expect(model.board.card("far") != nil) }

  binding.taken = { [] }
  if let written {
    // typed on, and written, before the end
    model.update { $0.setText(written, words("typed", c.lines ?? 1) + "!") }
    binding.flush()
    open = nil
    model.update {
      $0.finishEdit(written)
      $0.gravity(heights($0))
    }
    model.end("Edit Card")
  } else {
    canvas.release()
  }
  binding.flush()
  #expect(places(model.board) == c.after ?? c.want, "once it ended")
  if let written { #expect(model.board.card(written)?.text == words("typed", c.lines ?? 1) + "!") }
  var other = store.board(id)
  restack(&other)
  #expect(places(other) == c.after ?? c.want, "on another device")

  guard let undone = c.undone else {
    // what is moved next lies alike on both, whatever places the gesture left unwritten
    for (n, i) in model.board.cards.filter({ $0.id != "far" }).sorted(by: { $0.y < $1.y }).dropFirst().prefix(3).map(\.id).enumerated() {
      model.perform("Move") {
        $0.cards[$0.cardIndex(i)!].y = n % 2 == 1 ? 73 : 300
        restack(&$0)
      }
      binding.flush()
      var next = store.board(id)
      restack(&next)
      #expect(places(next) == places(model.board), "on another device, move \(n + 1) later")
    }
    return
  }
  model.undoManager.undo()
  #expect(places(model.board) == undone, "undone")
  if let w = c.write, w != "n" { #expect(model.board.card(w)?.text == w) }
}
