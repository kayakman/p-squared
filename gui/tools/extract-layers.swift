// Splits the chosen icon artwork (white P + orange 2 on charcoal) into two
// transparent 1024×1024 layers for Icon Composer: the P and the superscript 2.
import AppKit
import CoreGraphics
import ImageIO

let args = CommandLine.arguments
guard args.count == 4,
      let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    fatalError("uso: extract-layers <arte.png> <p.png> <dos.png>")
}
let w = img.width, h = img.height
var px = [UInt8](repeating: 0, count: w * h * 4)
let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))

// The rounded square of the artwork spans this box; it becomes the whole 1024 canvas.
let box = (x0: 25.0, y0: 25.0, size: 1205.0)
let out = 1024
func layer(_ alpha: (Double, Double, Double) -> Double, color: (Double, Double, Double)) -> CGImage {
    var o = [UInt8](repeating: 0, count: out * out * 4)
    for y in 0..<out {
        for x in 0..<out {
            // Average a 3×3 grid of source samples per output pixel (smooth edges).
            var a = 0.0
            for dy in 0..<3 {
                for dx in 0..<3 {
                    let sx = Int(box.x0 + (Double(x) + (Double(dx) + 0.5) / 3) * box.size / Double(out))
                    let sy = Int(box.y0 + (Double(y) + (Double(dy) + 0.5) / 3) * box.size / Double(out))
                    // Ignore the frame and its highlight: the glyph lives well inside.
                    guard sx > 150, sx < w - 150, sy > 150, sy < h - 150 else { continue }
                    let i = (sy * w + sx) * 4
                    a += max(0, min(1, alpha(Double(px[i]), Double(px[i + 1]), Double(px[i + 2])))) / 9
                }
            }
            if a <= 0 { continue }
            let j = (y * out + x) * 4
            o[j] = UInt8(color.0 * a); o[j + 1] = UInt8(color.1 * a); o[j + 2] = UInt8(color.2 * a); o[j + 3] = UInt8(a * 255)
        }
    }
    let c = CGContext(data: &o, width: out, height: out, bitsPerComponent: 8, bytesPerRow: out * 4,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    return c.makeImage()!
}
func save(_ i: CGImage, _ path: String) {
    let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(d, i, nil)
    CGImageDestinationFinalize(d)
}
// White, unsaturated pixels → the P (and its plug).
let p = layer({ r, g, b in
    let sat = max(r, g, b) - min(r, g, b)
    return sat > 60 ? 0 : (min(r, g, b) - 40) / 180
}, color: (255, 255, 255))
// Orange pixels → the 2.
let two = layer({ r, g, b in
    (r > 150 && r - b > 90) ? (r - b - 60) / 120 : 0
}, color: (255, 255, 255))
save(p, args[2])
save(two, args[3])
print("ok")
