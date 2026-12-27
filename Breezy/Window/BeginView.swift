import AppKit

/// On an empty board, which it is and how to begin, as on the web; under the canvas, which takes every press.
final class BeginView: NSView {
  private let name = NSTextField(labelWithString: "")
  private let how = NSTextField(labelWithString: "Double-click for a card, or click New Lane")

  /// The board's name; nil hides it all.
  var board: String? {
    didSet {
      isHidden = board == nil
      if let board, board != oldValue { name.stringValue = board }
    }
  }
  /// What it shows, a line each.
  var says: [String] { isHidden ? [] : [name.stringValue, how.stringValue] }

  override init(frame: NSRect) {
    super.init(frame: frame)
    isHidden = true
    name.font = .systemFont(ofSize: 22, weight: .semibold)
    how.font = .systemFont(ofSize: NSFont.systemFontSize)
    for l in [name, how] {
      l.textColor = Theme.ink2
      l.lineBreakMode = .byTruncatingTail
      l.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
      l.translatesAutoresizingMaskIntoConstraints = false
      addSubview(l)
      l.centerXAnchor.constraint(equalTo: centerXAnchor).isActive = true
      l.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -40).isActive = true
    }
    name.bottomAnchor.constraint(equalTo: centerYAnchor).isActive = true
    how.topAnchor.constraint(equalTo: centerYAnchor, constant: 4).isActive = true
    // one text to VoiceOver
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
  }

  override func accessibilityValue() -> Any? { says.joined(separator: "\n") }
  override func accessibilityChildren() -> [Any]? { [] }

  required init?(coder: NSCoder) { fatalError() }
}
