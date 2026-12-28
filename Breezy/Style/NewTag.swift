import AppKit

/// The dark tag with a light word, reversed in the dark, for what the other added.
enum NewTag {
  static let height = 18.0

  static func text(_ word: String) -> NSAttributedString {
    NSAttributedString(string: word, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: Theme.paper])
  }

  static func width(_ word: String) -> CGFloat { ceil(text(word).size().width) + 14 }

  /// For a card.
  static func layer(_ word: String, in appearance: NSAppearance) -> CATextLayer {
    let t = CATextLayer()
    appearance.performAsCurrentDrawingAppearance {
      let s = NSMutableAttributedString(attributedString: text(word))
      // resolved here: the layer draws itself later, in no appearance
      s.addAttribute(.foregroundColor, value: NSColor(cgColor: Theme.paper.cgColor)!, range: NSRange(location: 0, length: s.length))
      t.string = s
      t.backgroundColor = Theme.ink.cgColor
    }
    t.cornerRadius = height / 2
    t.alignmentMode = .center
    t.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
    t.bounds = CGRect(x: 0, y: 0, width: width(word), height: height)
    return t
  }
}

/// The tag on a board's row.
final class NewTagView: NSView {
  /// Empty, it takes no room.
  var word = "" {
    didSet {
      guard word != oldValue else { return }
      isHidden = word.isEmpty
      invalidateIntrinsicContentSize()
      needsDisplay = true
    }
  }

  init() {
    super.init(frame: .zero)
    isHidden = true
    setContentCompressionResistancePriority(.required, for: .horizontal)
    setContentHuggingPriority(.required, for: .horizontal)
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
  }

  required init?(coder: NSCoder) { fatalError() }

  override func accessibilityValue() -> Any? { word }
  override var intrinsicContentSize: NSSize { NSSize(width: NewTag.width(word), height: NewTag.height) }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func draw(_ dirtyRect: NSRect) {
    Theme.ink.setFill()
    NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2).fill()
    let s = NewTag.text(word), size = s.size()
    s.draw(at: NSPoint(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2))
  }
}
