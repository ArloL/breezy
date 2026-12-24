import Foundation

/// A card as the clipboard carries it: where and how tall it stood, for placing its copy.
public struct ClipCard: Codable, Equatable, Sendable {
  public var id: String
  public var x: Double
  public var y: Double
  public var w: Double
  public var h: Double
  public var text: String
  public var color: Int
  public var notes: String?

  public init(id: String, x: Double, y: Double, w: Double, h: Double, text: String, color: Int, notes: String? = nil) {
    self.id = id
    self.x = x
    self.y = y
    self.w = w
    self.h = h
    self.text = text
    self.color = color
    self.notes = notes
  }

  /// Every copy is a card wide, whatever the width says; a height, colour or notes of the wrong type or missing is
  /// mended as the web app mends it, not refused.
  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    x = try c.decode(Double.self, forKey: .x)
    y = try c.decode(Double.self, forKey: .y)
    w = Metrics.cardWidth
    h = (try? c.decode(Double.self, forKey: .h)).flatMap { $0 > 0 ? $0 : nil } ?? 2 * Metrics.grid
    text = try c.decode(String.self, forKey: .text)
    color = (try? c.decode(Double.self, forKey: .color)).map { Int($0.rounded().clamped(1, 5)) } ?? 1
    notes = (try? c.decode(String.self, forKey: .notes)).flatMap { $0.isEmpty ? nil : $0 }
  }

  private enum CodingKeys: String, CodingKey { case id, x, y, w, h, text, color, notes }

  /// A coordinate that is no number is written as null, as `JSON.stringify` writes it.
  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    for (v, k) in [(x, CodingKeys.x), (y, .y), (w, .w), (h, .h)] {
      if v.isFinite { try c.encode(v, forKey: k) } else { try c.encodeNil(forKey: k) }
    }
    try c.encode(id, forKey: .id)
    try c.encode(text, forKey: .text)
    try c.encode(color, forKey: .color)
    try c.encodeIfPresent(notes, forKey: .notes)
  }
}

/// Cards copied from `board`, in reading order; the web app's `Clip`.
public struct Clip: Codable, Equatable, Sendable {
  public var v = 1
  public var board: String
  public var cards: [ClipCard]

  public init(board: String, cards: [ClipCard]) {
    self.board = board
    self.cards = cards
  }

  /// The fronts in the clip's order, a blank line between.
  public var text: String { cards.map(\.text).joined(separator: "\n\n") }

  /// The text as HTML with the clip as JSON in a `data-breezy` attribute, as the web app writes it.
  public var html: String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
    var json = String(decoding: try! encoder.encode(self), as: UTF8.self)
    json = json.replacingOccurrences(of: "&", with: "\\u0026").replacingOccurrences(of: "<", with: "\\u003c").replacingOccurrences(of: ">", with: "\\u003e")
      .replacingOccurrences(of: "\u{00A0}", with: "\\u00a0")
    return "<div data-breezy=\"\(json.htmlEscaped)\">\(text.htmlEscaped.replacingOccurrences(of: "\n", with: "<br>"))</div>"
  }

  /// The clip in the first `data-breezy` attribute of `html`, wherever the browser put it; nil if there is none or it is no clip.
  public init?(html: String) {
    guard let key = html.range(of: " data-breezy=\"") ?? html.range(of: "\tdata-breezy=\"") ?? html.range(of: "\ndata-breezy=\""),
      let end = html[key.upperBound...].firstIndex(of: "\"")
    else { return nil }
    let json = String(html[key.upperBound..<end]).htmlUnescaped
    guard let clip = try? JSONDecoder().decode(Clip.self, from: Data(json.utf8)), clip.v == 1 else { return nil }
    self = clip
  }
}

/// What a pasteboard holding `html` and `text` puts on the board: Breezy's cards; else the text, for one card, its lines
/// ending in \n and the blanks at its end left off, as a card's edit leaves them; nil for no text or only blanks. The web
/// app's `pasted`.
public enum Pasted: Equatable, Sendable {
  case cards(Clip)
  case text(String)

  public init?(html: String?, text: String?) {
    if let clip = html.flatMap({ Clip(html: $0) }) {
      self = .cards(clip)
      return
    }
    let t = (text ?? "").replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").trimmingTrailingWhitespace()
    guard !t.isEmpty else { return nil }
    self = .text(t)
  }
}

extension Double {
  fileprivate func clamped(_ lo: Double, _ hi: Double) -> Double { Swift.min(hi, Swift.max(lo, self)) }
}

extension String {
  fileprivate var htmlEscaped: String {
    replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
  }

  fileprivate var htmlUnescaped: String {
    var out = ""
    var rest = Substring(self)
    while let amp = rest.firstIndex(of: "&") {
      out += rest[..<amp]
      rest = rest[amp...]
      guard let semi = rest.firstIndex(of: ";"), rest.distance(from: rest.startIndex, to: semi) <= 10 else {
        out += "&"
        rest = rest.dropFirst()
        continue
      }
      let name = rest[rest.index(after: rest.startIndex)..<semi].lowercased()
      let named = ["quot": "\"", "amp": "&", "lt": "<", "gt": ">", "apos": "'", "nbsp": "\u{00A0}"]
      var decoded = named[name]
      if decoded == nil, name.hasPrefix("#") {
        let n = name.hasPrefix("#x") ? UInt32(name.dropFirst(2), radix: 16) : UInt32(name.dropFirst())
        decoded = n.flatMap(Unicode.Scalar.init).map { String(Character($0)) }
      }
      if let decoded {
        out += decoded
        rest = rest[rest.index(after: semi)...]
      } else {
        out += "&"
        rest = rest.dropFirst()
      }
    }
    return out + rest
  }
}

extension Board {
  /// The selected cards, lanes left out, in reading order; nil when none is a card.
  public func clip(board: String, ids: Set<String>, heightOf: HeightOf) -> Clip? {
    let cards = self.cards.filter { ids.contains($0.id) }.sorted { ($0.y, $0.x) < ($1.y, $1.x) }
      .map { ClipCard(id: $0.id, x: $0.x, y: $0.y, w: $0.w, h: heightOf($0.id), text: $0.text, color: $0.color, notes: $0.notes?.isEmpty == false ? $0.notes : nil) }
    return cards.isEmpty ? nil : Clip(board: board, cards: cards)
  }

  /// Adds copies of the clip's cards and returns their ids, in clip order. On the clip's board a copy
  /// of a card in a lane goes right below its original, or, the original gone, before the first card
  /// of that lane's column at or below where it stood; the rest, their originals gone, go where those
  /// stood if no card or lane is on any of these places, else they move as a block to the clear space
  /// nearest their originals, or on another board nearest `centre`. Lane copies go one at a time, the
  /// board settled after each, so that a run of cut cards finds its places among those put back. `also`
  /// is taken too: what others have not finished, where it is drawn. As the web app's `paste`.
  @discardableResult
  public mutating func paste(_ clip: Clip, board: String, centre: Point, heightOf measured: HeightOf, also: [Rect] = []) -> [String] {
    let same = clip.board == board
    let ids = clip.cards.map { _ in newID() }
    // A copy is as tall as its clip card until the board is measured afresh: it carries the text measured.
    let copies = Dictionary(uniqueKeysWithValues: zip(ids, clip.cards.map(\.h)))
    func heightOf(_ id: String) -> Double { copies[id] ?? measured(id) }
    var free: [(ClipCard, Card)] = []
    func home(_ r: Rect) -> Lane? { lanes.first { $0.rect.takes(r) } }
    for (k, id) in zip(clip.cards, ids) {
      var copy = Card(id: id, x: k.x, y: k.y, w: k.w, text: k.text, notes: k.notes, color: k.color)
      let o = same ? card(k.id) : nil
      let kr = Rect(x: k.x, y: k.y, w: k.w, h: k.h)
      let l = same && o == nil ? home(kr) : nil
      if let o, home(o.rect(height: heightOf(o.id))) != nil {
        // Top just after the original's: settle orders the copy next.
        copy.x = o.x
        copy.y = o.y + 1
      } else if let l {
        let n = cards.filter { $0.y >= k.y && l.rect.takes($0.rect(height: heightOf($0.id))) && kr.sharesColumn(with: $0.rect(height: heightOf($0.id))) }
          .min { $0.y < $1.y }
        // Top just before n's.
        if let n { copy.y = n.y - 1 }
      } else {
        free.append((k, copy))
        continue
      }
      cards.append(copy)
      gravity(heightOf)
    }
    if !free.isEmpty {
      let x0 = free.map(\.0.x).min()!, y0 = free.map(\.0.y).min()!
      let w = free.map { $0.0.x + $0.0.w }.max()! - x0, h = free.map { $0.0.y + $0.0.h }.max()! - y0
      let at = same ? Point(x: x0, y: y0) : Point(x: centre.x - w / 2, y: centre.y - h / 2)
      let taken = rects(heightOf) + also
      let back = same && free.allSatisfy { k, _ in
        card(k.id) == nil && !taken.contains { $0.intersects(Rect(x: k.x, y: k.y, w: k.w, h: k.h)) }
      }
      let s = back ? (x: x0, y: y0) : openSpot(w: w, h: h, near: at.x, at.y, heightOf: heightOf, also: also)
      for (k, var c) in free {
        c.x = k.x + s.x - x0
        c.y = k.y + s.y - y0
        cards.append(c)
      }
    }
    gravity(heightOf)
    return ids
  }
}
