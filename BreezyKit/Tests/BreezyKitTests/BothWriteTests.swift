import Foundation
import Testing
@testable import BreezyKit

/// As web/test/both-write.test.ts's, whose cases these are.
private struct BothWrite: Decodable, CustomTestStringConvertible {
  var name: String
  var steps: [String]
  var want: [String]
  var from: Double?
  var to: Double?
  var loose: Double?
  var apart: Bool?
  /// Held to drawing no card on another at each rest, others' unfinished cards among them, and what the
  /// people of the steps see to staying at an edit's end.
  var clear: Bool?
  var testDescription: String { name }
}

private func lines(_ s: String) -> String { s.replacingOccurrences(of: "/", with: "\n") }
private func height(_ c: Card) -> Double { Double(24 * (1 + c.text.split(separator: "\n", omittingEmptySubsequences: false).count)) }
private func heights(_ b: Board) -> HeightOf {
  let h = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, height($0)) })
  return { h[$0] ?? 48 }
}

/// A person with the board open on a device of their own, who edits as the Mac's canvas does.
@MainActor private final class Writer {
  let store: Store
  let id: String
  let model: BoardModel
  let binding: BoardBinding
  let canvas: CanvasCore
  var editing: String?
  var others: () -> [Writer] = { [] }
  /// What the others see it hold: let go only once its last change is merged and pulled, as GestureHolds does.
  var holds: Set<String> = []
  var inHand: Set<String> { canvas.held.ids.union(editing.map { [$0] } ?? []) }

  init(_ store: Store, _ id: String) {
    (self.store, self.id) = (store, id)
    model = BoardModel(board: store.board(id))
    canvas = CanvasCore(model: model)
    binding = BoardBinding(id: id, model: model, store: store) { _, _ in }
    binding.restack = { [unowned model] in $0.gravity(heights($0), beside: model.beside) }
    binding.editing = { [unowned self] in editing }
    binding.taken = { [unowned self] in others().reduce(into: Set()) { $0.formUnion($1.holds) } }
    binding.shown = { [unowned self] in shown }
    var measured = heights(model.board)
    model.onChange = { [unowned model] _ in measured = heights(model.board) }
    canvas.heightOf = { measured($0) }
    canvas.tallOf = height
    canvas.overlay = { [unowned self] in overlay }
    binding.blocked = { [unowned self] b, _ in
      editing = nil
      model.cancel(to: b)
    }
  }

  var overlay: [String: LiveFields] { others().reduce(into: [:]) { $0.merge($1.live) { a, _ in a } } }
  var shown: Board { model.board.overlaid(overlay) }
  /// What it showed of a card stays over the others' boards until they pulled what it then pushed, as Live keeps it.
  private var last: [String: LiveFields] = [:]
  var live: [String: LiveFields] {
    if let editing { last = Records.liveFields(from: model.gestureStartBoard!, to: model.board, ids: [editing], board: id) }
    return last
  }
  func pulled() { if editing == nil { last = [:] } }

  func stack(_ b: inout Board) { b.gravity(heights(b), beside: model.beside) }

  func new(_ y: Double) {
    model.begin()
    let b = shown
    model.beside = Beside(b, over: model.board, heightOf: heights(b))
    model.update { [unowned self] in editing = $0.placeCard(x: 24, y: y, heightOf: heights($0), beside: model.beside) }
  }

  func type(_ s: String) {
    model.update { [unowned self] in
      $0.setText(editing!, $0.card(editing!)!.text + lines(s))
      stack(&$0)
    }
  }

  /// Where a press on card `id` is, and where it goes for the card's top to come to `y`.
  func grip(_ id: String, y: Double? = nil) -> Point { Point(x: 144, y: (y ?? model.board.card(id)!.y) + 24) }

  func done() {
    let open = editing!
    editing = nil
    model.update { [unowned self] in
      $0.finishEdit(open)
      stack(&$0)
    }
    model.end("Edit Card")
  }
}

@MainActor @Test(arguments: try JSONDecoder().decode([BothWrite].self, from: fixture("both-write.json")))
private func whatPeopleWritingInOneLaneWroteIsAllKeptAndTheirBoardsEndTheSame(c: BothWrite) throws {
  let first = Store()
  let id = first.createBoard(title: "B", contents: board(
    ["a", "b", "c", "d", "e"].enumerated().map { card($1, 24, 72 + 72 * Double($0), $1) } + (c.loose.map { [card("loose", 24, $0, "loose")] } ?? []), [lane("l", 0, 0, 288, c.from ?? 720)]))
  settle(first)
  let all = ["A", "B", "C"].map { Writer($0 == "A" ? first : Store(state: first.state), id) }
  for d in all { d.others = { [unowned d] in all.filter { $0 !== d } } }
  var names: [String: String] = [:], version = 1
  func name(_ id: String) -> String { names.first { $0.value == id }?.key ?? id }
  func column(_ b: Board) -> [Card] { b.cards.sorted { $0.y < $1.y } }
  func clear(_ b: Board, _ what: Comment) {
    let cs = column(b)
    for (above, c) in zip(cs, cs.dropFirst()) { #expect(c.y >= above.y + height(above), what) }
  }
  let writers = zip(["A", "B", "C"], all).filter { n, _ in c.steps.contains { $0.hasPrefix(n) } }.map(\.1)
  for step in c.steps {
    let d = all[["A", "B", "C"].firstIndex(of: String(step.prefix(1)))!], before = writers.map { column($0.canvas.drawn()) }
    // `then`: at once, before anything is written
    for one in step.dropFirst(2).components(separatedBy: " then ") {
      let w = one.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
      let on = w.count > 1 ? names[w[1]] ?? w[1] : ""
      switch w[0] {
      case "new":
        let rest = w[2].split(separator: " ", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        d.new(Double(rest[0])!)
        names[w[1]] = d.editing!
        if !rest[1].isEmpty { d.type(rest[1]) }
      case "write":
        if d.editing == nil {
          d.model.begin()
          d.editing = on
        }
        d.type(w[2])
      case "done": d.done()
      case "press": d.canvas.press(at: d.grip(on))
      case "drag": d.canvas.dragged(to: d.grip(on, y: Double(w[2])!))
      case "release": d.canvas.release()
      case "cancel": d.canvas.cancel()
      case "undo": d.model.undoManager.undo()
      default:
        d.model.perform(w[0]) {
          if w[0] == "delete" { $0.remove([on]) } else { $0.cards[$0.cardIndex(on)!].y = Double(w[2])! }
          d.stack(&$0)
        }
      }
    }
    for o in all { o.holds.formUnion(o.inHand) }
    for o in all { _ = o.live }
    for o in all {
      o.binding.flush()
      if o.model.inGesture { continue }
      let sent = o.store.pending.map { p in
        version += 1
        return Incoming(id: p.id, version: version, record: p.record)
      }
      if sent.isEmpty { continue }
      for p in sent { o.store.accepted(p.id, version: p.version, record: p.record) }
      for x in all where x !== o {
        x.store.merge(sent)
        x.binding.pull()
      }
    }
    func stays() {
      if c.clear == true, step.hasSuffix(" done") { #expect(writers.map { column($0.canvas.drawn()) } == before, "nothing jumps at \(step)") }
    }
    stays()
    // let go after the push, as in the app
    for o in all { o.pulled() }
    for o in all { o.holds.formIntersection(o.inHand) }
    for o in all { o.binding.held() }
    // but under a drag, which floats over them
    for o in all where o.canvas.held.ids.isEmpty { clear(o.model.board, "after \(step)") }
    if c.clear == true { for o in all { clear(o.canvas.drawn(), "drawn after \(step)") } }
    stays()
    // at each rest all draw one order, of the cards all have (#694)
    if c.apart == true || all.contains(where: { !$0.canvas.held.ids.isEmpty }) || all.filter(\.model.inGesture).count > 1 { continue }
    let drawn = all.map { $0.canvas.drawn().cards }, common = drawn.dropFirst().reduce(Set(drawn[0].map(\.id))) { $0.intersection($1.map(\.id)) }
    for cards in drawn {
      #expect(cards.filter { common.contains($0.id) }.sorted { $0.y < $1.y }.map { name($0.id) } == drawn[0].filter { common.contains($0.id) }.sorted { $0.y < $1.y }.map { name($0.id) }, "drawn after \(step)")
    }
  }
  for o in all {
    let shown = column(o.model.board)
    #expect(shown.map { "\(name($0.id)) \($0.text)" } == c.want.map(lines))
    #expect(shown == column(all[0].model.board))
    #expect(o.model.board.lanes[0].h == c.to ?? c.from ?? 720)
    var stored = o.store.board(id)
    #expect(stored.lanes[0].h == o.model.board.lanes[0].h, "stored")
    o.stack(&stored)
    #expect(column(stored) == shown, "stored")
    clear(o.shown, "shown")
  }
  // and all draw them so, nothing held
  let ends = all.map { column($0.canvas.drawn()).map { name($0.id) } }
  for e in ends { #expect(e == ends[0], "drawn at the end") }
}
