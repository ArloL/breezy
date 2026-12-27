import Foundation
import Testing
@testable import BreezyKit

/// As web/test/lane-grows-over.test.ts's, whose cases these are.
struct GrowsOver: Decodable, CustomTestStringConvertible {
  struct Drag: Decodable {
    var id: String, to: Point
    init(from decoder: Decoder) throws {
      var c = try decoder.unkeyedContainer()
      id = try c.decode(String.self)
      to = Point(x: try c.decode(Double.self), y: try c.decode(Double.self))
    }
  }
  var name: String, lanes: [[Double]], cards: [String: [Double]], drag: Drag, want: [String: [Double]], h: [Double]
  var testDescription: String { name }
}

@MainActor @Test(arguments: try JSONDecoder().decode([GrowsOver].self, from: fixture("lane-grows-over.json")))
func aLooseCardALaneGrowsOverIsCentredInIt(c: GrowsOver) {
  let was = board(c.cards.sorted { $0.key < $1.key }.map { card($0, $1[0], $1[1]) },
                  c.lanes.enumerated().map { lane("l\($0)", $1[0], $1[1], $1[2], $1[3]) })
  let core = CanvasCore(model: BoardModel(board: was)), at = c.cards[c.drag.id]!
  core.heightOf = h48
  let from = Point(x: at[0] + 100, y: at[1] + 20), to = Point(x: c.drag.to.x + 100, y: c.drag.to.y + 20)
  core.press(at: from)
  core.dragged(to: to)
  core.dragged(to: from)
  #expect(core.board == was, "dragged there and back, not let go")
  core.dragged(to: to)
  core.release()
  #expect(Dictionary(uniqueKeysWithValues: core.board.cards.map { ($0.id, [$0.x, $0.y]) }) == c.want)
  #expect(core.board.lanes.map(\.h) == c.h)
  var again = core.board
  again.gravity(h48)
  #expect(again == core.board, "stacked again, as on the other device")
  core.model.undoManager.undo()
  #expect(core.board == was, "one undo step")
}

private func heights(_ b: Board) -> HeightOf {
  let h = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(24 * (1 + $0.text.components(separatedBy: "\n").count))) })
  return { h[$0] ?? 48 }
}

@MainActor @Test func typingThatGrewALaneOverALooseCardTakenBackTakesTheCardBackAcrossToo() {
  let was = board([card("a", 24, 72), card("loose", 80, 264)], [lane("l", 0, 0, 288, 240)])
  let model = BoardModel(board: was)
  model.restack = { $0.gravity(heights($0)) }
  func type(_ text: String, _ depth: Int, stepped: Bool) -> Double? {
    var b = model.board
    b.setText("a", text)
    model.type("a", text, depth: depth, stepped: stepped, heightOf: heights(b))
    return model.board.card("loose")?.x
  }
  let long = "t\n1\n2\n3\n4\n5\n6"
  model.beginTyping()
  #expect(type(long, 1, stepped: false) == 24)
  #expect(type("t", 0, stepped: true) == 80)
  #expect(type(long, 1, stepped: true) == 24)
  #expect(type("t", 0, stepped: true) == 80)
  model.endTyping("a", "Edit Card", heightOf: h48)
  #expect(model.board == was)
}

@MainActor private final class Side {
  let store: Store, id: String, model: BoardModel, binding: BoardBinding
  var open: String?

  init(_ store: Store, _ id: String) {
    (self.store, self.id) = (store, id)
    model = BoardModel(board: store.board(id))
    binding = BoardBinding(id: id, model: model, store: store)
    binding.restack = { $0.gravity(heights($0)) }
    binding.editing = { [unowned self] in open }
  }

  func begin(_ card: String) {
    model.begin()
    open = card
  }

  /// Types, which is written at once.
  func type(_ text: String) {
    model.update { b in
      b.setText(open!, text)
      b.gravity(heights(b))
    }
    binding.flush()
  }

  func end() {
    open = nil
    model.end("Edit Card")
    binding.flush()
  }

  func add(_ card: Card) {
    model.perform("New Card") { $0.cards.append(card) }
    binding.flush()
  }

  /// How far across the loose card is, as shown here and as the board opened again shows it.
  var across: [Double?] {
    var again = store.board(id)
    again.gravity(heights(again))
    return [model.board, again].map { $0.card("loose")?.x }
  }

  var all: [String: [Double]] {
    Dictionary(uniqueKeysWithValues: model.board.cards.map { ($0.id, [$0.x, $0.y]) } + model.board.lanes.map { ($0.id, [$0.h]) })
  }
}

/// Two devices on lane "l" of a and b, full, and a loose card below its end, not in its middle.
@MainActor private final class Two {
  let x: Side, y: Side
  private var version = 1

  init(loose: Double = 264) {
    let store = Store(), other = Store()
    let id = store.createBoard(title: "B", contents: board([card("a", 24, 72, "x"), card("b", 24, 144, "x"), card("loose", 80, loose, "x")], [lane("l", 0, 0, 288, 240)]))
    settle(store)
    other.merge(store.state.records.map { Incoming(id: $0.key, version: 1, record: $0.value.current) })
    (x, y) = (Side(store, id), Side(other, id))
    x.binding.taken = { [unowned y] in Set([y.open].compactMap { $0 }) }
    y.binding.taken = { [unowned x] in Set([x.open].compactMap { $0 }) }
  }

  /// What each writes goes to the other, all of it at once; → the ids written.
  @discardableResult func sync() -> [String] {
    let sent = [x.store.pending, y.store.pending]
    for (pending, (from, to)) in zip(sent, [(x, y), (y, x)]) {
      for p in pending {
        version += 1
        from.store.accepted(p.id, version: version, record: p.record)
        to.store.merge([Incoming(id: p.id, version: version, record: p.record)])
      }
    }
    for d in [x, y] {
      d.binding.pull()
      d.binding.held()
      d.binding.flush()
    }
    return sent.joined().map(\.id).sorted()
  }

  func expect(across want: Double) {
    for d in [x, y] { #expect(d.across == [want, want]) }
    #expect(x.all == y.all)
    #expect([sync(), sync()] == [[], []], "and no more is written")
  }
}

@MainActor @Test(arguments: [false, true])
func bothDevicesStoreACardALaneGrewOverInItsMiddleWhicheverTyped(second: Bool) {
  let both = Two(), d = second ? both.y : both.x
  d.begin("b")
  d.type("1\n2\n3\n4")
  both.sync()
  d.end()
  both.sync()
  for e in [both.x, both.y] { #expect(e.store.board(e.id).card("loose")?.x == 24) }
  both.expect(across: 24)
}

@MainActor @Test func aCardALaneGrowsOverByWhatEachDeviceAddedAtOnceIsInItsMiddleOnBoth() {
  // neither alone makes the lane reach it
  let both = Two(loose: 312)
  both.x.add(card("n", 24, 216, "x"))
  both.y.add(card("m", 24, 217, "x"))
  #expect([both.x.across, both.y.across] == [[80, 80], [80, 80]])
  both.sync()
  both.expect(across: 24)
  both.y.add(card("o", 24, 400, "x"))
  both.sync()
  both.expect(across: 24)
}

@MainActor @Test(arguments: [false, true])
func aCardAnotherWritesInStaysWhereItIsAcrossAsALaneGrowsOverIt(writerFirst: Bool) {
  let both = Two(), x = both.x, y = both.y
  y.begin("loose")
  y.type("mine")
  both.sync()
  x.begin("b")
  for text in ["1\n2\n3", "1\n2\n3\n4", "1\n2\n3\n4\n5"] {
    x.type(text)
    both.sync()
    #expect(y.across[0] == 80, "\(text)")
  }
  #expect(y.model.board.lanes[0].h > 300, "the lane has grown over it")
  y.type("mine too")
  #expect(y.across[0] == 80, "as it is typed into")
  for d in writerFirst ? [y, x] : [x, y] {
    d.end()
    both.sync()
    if y.open != nil { #expect(y.across[0] == 80, "until its edit ends") }
  }
  both.sync()
  // the lane stored as grown before the card was let go has it where it is; else it is loose in the store still
  both.expect(across: writerFirst ? 24 : 80)
}
