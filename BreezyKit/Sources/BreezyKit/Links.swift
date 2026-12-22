import Foundation

/// A web address in a card's text, and what it opens.
public struct Link: Equatable, Sendable {
  public var range: NSRange
  public var url: String

  // as web/links.ts; an invisible character ends an address too, as one can make it read as another
  private static let address = try! NSRegularExpression(
    pattern: #"(?<![\p{L}\p{N}_])(?:https?://|(?<![@/.\-])www\.(?=[\p{L}\p{N}\-]+\.\p{L}))[\p{L}\p{N}][^\s\p{Cc}\p{Cf}<>"«»“”„]*"#,
    options: .caseInsensitive)
  private static let closes: [Character: Character] = [")": "(", "]": "[", "}": "{"]

  /// The http and https addresses in `text`, without the stop or the bracket that ends the sentence around one.
  public static func all(in text: String) -> [Link] {
    let ns = text as NSString
    return address.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { m in
      var s = ns.substring(with: m.range)
      var n: [Character: Int] = [:]
      for c in s { n[c, default: 0] += 1 }
      while let c = s.last, ".,:;!?'’…".contains(c) || closes[c].map({ n[c, default: 0] > n[$0, default: 0] }) == true {
        n[c, default: 0] -= 1
        s.removeLast()
      }
      let url = s.lowercased().hasPrefix("www") ? "https://\(s)" : s
      // none with a user before its host, as an e-mail address has, or one made to read as another's
      guard let u = web(url), u.user == nil else { return nil }
      return Link(range: NSRange(location: m.range.location, length: s.utf16.count), url: url)
    }
  }

  /// `url` to hand to the system; nothing but http and https, as others write on the board too.
  public static func web(_ url: String) -> URL? {
    // the letters past ASCII here, as URL would write an address's %20 beside them as %2520
    let kept = CharacterSet.urlQueryAllowed.union(CharacterSet(charactersIn: "%#[]")), path = url.dropFirst(8).firstIndex { "/?#".contains($0) } ?? url.endIndex
    let whole = url[..<path] + (url[path...].addingPercentEncoding(withAllowedCharacters: kept) ?? "")
    guard let u = URL(string: String(whole)), ["http", "https"].contains(u.scheme?.lowercased()), u.host?.isEmpty == false else { return nil }
    // URL takes any number for a port
    if let port = url[..<path].split(separator: ":").dropFirst(2).last, UInt16(port) == nil { return nil }
    return u
  }
}
