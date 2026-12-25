import Foundation
import Testing
@testable import BreezyKit

/// As web/test/typing-lane.test.ts's, whose cases these are.
private struct TypingLane: Decodable, CustomTestStringConvertible {
  struct Step: Decodable {
    var does: String
    var want: [String: Double]
    init(from decoder: Decoder) throws {
      var c = try decoder.unkeyedContainer()
      does = try c.decode(String.self)
      want = try c.decode([String: Double].self)
    }
  }
  var name: String
  var steps: [Step]
  var undos: Int
  var testDescription: String { name }
}

private func heights(_ b: Board) -> HeightOf {
  let h = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(24 * (1 + $0.text.split(separator: "\n", omittingEmptySubsequences: false).count))) })
  return { h[$0] ?? 48 }
}

@MainActor @Test(arguments: try JSONDecoder().decode([TypingLane].self, from: fixture("typing-lane.json")))
private func aLaneGoesBackAndOnWithTheTypingInItsCard(c: TypingLane) {
  let store = Store()
  let id = store.createBoard(title: "B", contents: board([card("a", 24, 72, "a"), card("b", 24, 144, "b"), card("loose", 24, 264, "loose")], [lane("lane", 0, 0, 288, 216)]))
  settle(store)
  let model = BoardModel(board: store.board(id)), binding = BoardBinding(id: id, model: model, store: store) { _, _ in }
  let restack = { [unowned model] (b: inout Board) in b.gravity(heights(b), beside: model.beside) }
  binding.restack = restack
  var measured = heights(model.board)
  model.onChange = { [unowned model] _ in measured = heights(model.board) }
  // the card open, and its text after each stretch
  var open: String?, made = "", name = "", texts: [String] = [], depth = 0, version = 9
  binding.editing = { open }
  binding.blocked = { b, _ in
    open = nil
    model.cancel(to: b)
  }
  func edit(_ id: String, _ step: String) {
    (open, name, texts, depth) = (id, step, [model.board.card(id)!.text], 0)
    model.beginTyping()
  }
  func show(stepped: Bool) {
    var b = model.board
    b.setText(open!, texts[depth])
    let h = heights(b)
    model.type(open!, texts[depth], depth: depth, stepped: stepped, heightOf: h)
  }
  func type(_ text: String) {
    texts = texts[...depth] + [text]
    depth += 1
    show(stepped: false)
  }
  func layout(_ b: Board) -> [String: Double] {
    Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id == made ? "n" : $0.id, $0.y) } + b.lanes.map { ($0.id, $0.h) })
  }
  for (n, step) in c.steps.enumerated() {
    let w = step.does.split(separator: " ").map(String.init)
    switch w[0] {
    case "open": edit(w[1], "Edit Card")
    case "new":
      model.begin()
      model.update { made = $0.placeCard(x: 24, y: Double(w[1])!, heightOf: heights($0), beside: model.beside) }
      edit(made, "New Card")
    case "type": type(texts[depth] + w[1].replacingOccurrences(of: "/", with: "\n"))
    case "cut": type("")
    case "erase":
      // in the stretch it was typed in, which is none once all of it is gone
      texts[depth].removeLast(Int(w[1])!)
      if depth > 0, texts[depth] == texts[depth - 1] { depth -= 1 }
      show(stepped: false)
    case "undo", "redo":
      if open == nil { w[0] == "undo" ? model.undoManager.undo() : model.undoManager.redo(); break }
      depth += w[0] == "undo" ? -1 : 1
      show(stepped: true)
    case "done":
      let id = open!
      open = nil
      model.endTyping(id, name) { measured($0) }
    default:
      let b = store.board(id)
      version += 1
      if var l = b.lane(w[1]) {
        l.h = Double(w[2])!
        store.merge([Incoming(id: l.id, version: version, record: Records.lane(l, board: id))])
      } else {
        var r = store.state.records[w[1]]!.base!
        r["pos"] = Records.pair(24, Double(w[2])!)
        store.merge([Incoming(id: w[1], version: version, record: r)])
      }
      binding.pull()
    }
    binding.flush()
    #expect(layout(model.board) == step.want, "\(n + 1): \(step.does)")
  }
  var undos = 0
  while model.undoManager.canUndo {
    model.undoManager.undo()
    undos += 1
  }
  #expect(undos == c.undos)
  for _ in 0..<undos { model.undoManager.redo() }
  binding.flush()
  var other = store.board(id)
  restack(&other)
  #expect(layout(other) == c.steps.last!.want, "on another device")
}
