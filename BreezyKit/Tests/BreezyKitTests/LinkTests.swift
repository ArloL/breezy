import Foundation
import Testing
@testable import BreezyKit

private struct LinkCase: Decodable {
  var text: String
  var links: [[String]]
}

@Test func addressesAreFoundAsTheSharedCasesHaveThem() throws {
  for c in try JSONDecoder().decode([LinkCase].self, from: fixture("links.json")) {
    #expect(Link.all(in: c.text).map { [(c.text as NSString).substring(with: $0.range), $0.url] } == c.links, "\(c.text)")
  }
}

/// As in web/test/links.test.ts.
@Test func anAddressWithManyClosingBracketsIsFoundAtOnce() {
  var links: [Link] = []
  let time = ContinuousClock().measure { links = Link.all(in: "https://example.org/(a)" + String(repeating: ")", count: 40_000)) }
  #expect(links.map(\.url) == ["https://example.org/(a)"])
  #expect(time < .seconds(2))
}

@Test func onlyHTTPAndHTTPSOpen() {
  for url in ["javascript:alert(1)", "javascript://example.org/%0aalert(1)", "ftp://example.org", "file:///etc/passwd", "data:text/html,a", "/a", "https://", ""] { #expect(Link.web(url) == nil, "\(url)") }
  #expect(Link.web("HTTPS://example.org/a%20b?c=d#e")?.absoluteString == "HTTPS://example.org/a%20b?c=d#e")
  #expect(Link.web("https://münchen.example/straße%20b")?.absoluteString == "https://xn--mnchen-3ya.example/stra%C3%9Fe%20b")
}

private let address = "https://example.org/a"

/// A card with a link in its left half, and what the board opens.
@MainActor private func linked() -> (CanvasCore, () -> [String]) {
  let c = CanvasCore(model: BoardModel(board: board([card("a", 0, 0), card("b", 300, 0)])))
  var opened: [String] = []
  c.heightOf = h48
  c.linkAt = { $0.id == "a" && ($1.x < 100 || $1.x > 220) ? address : nil }
  c.openLink = { opened.append($0) }
  return (c, { opened })
}
private let onLink = Point(x: 10, y: 10)

@MainActor @Test func aClickOnALinkSelectsItsCardAndOpensIt() {
  let (c, opened) = linked()
  c.selection = ["a", "b"]
  c.press(at: onLink)
  #expect(opened() == [])
  c.dragged(to: Point(x: 12, y: 12))
  c.release()
  #expect(opened() == [address])
  #expect(c.selection == ["a"])
}

@MainActor @Test func aDragFromALinkMovesTheCardAndOpensNothing() {
  let (c, opened) = linked()
  c.press(at: onLink)
  c.dragged(to: Point(x: 10, y: 110))
  #expect(c.held.ids == ["a"])
  c.dragged(to: onLink)
  c.release()
  c.press(at: Point(x: 150, y: 10))
  c.dragged(to: onLink)
  c.release()
  #expect(opened() == [])
}

@MainActor @Test(arguments: [(true, false), (false, true)]) func shiftOrOptionOnALinkOpensNothing(shift: Bool, option: Bool) {
  let (c, opened) = linked()
  c.press(at: onLink, shift: shift, option: option)
  c.release()
  #expect(opened() == [])
  #expect(c.selection == ["a"])
}

@MainActor @Test func aDoubleClickOnALinkOpensItOnce() {
  let (c, opened) = linked()
  for n in 1...2 {
    c.press(at: onLink, clickCount: n)
    c.release()
  }
  #expect(opened() == [address])
}

@MainActor @Test func aClickThatEndsAnEditOpensNothing() {
  let (c, opened) = linked()
  c.editing = { true }
  let aimed = c.hit(at: onLink)
  c.editing = { false }
  c.press(at: onLink, on: aimed)
  c.release()
  #expect(opened() == [])
  #expect(c.selection == ["a"])
}

@MainActor @Test func aLinkIsNoneUnderItsCardsCornerNorOnACardSomeoneElseHolds() {
  let (c, _) = linked()
  #expect(c.link(at: onLink) == address)
  #expect(c.link(at: Point(x: 230, y: 10)) == address)
  #expect(c.link(at: Point(x: 230, y: 40)) == nil)
  c.taken = { ["a"] }
  #expect(c.link(at: onLink) == nil)
}
