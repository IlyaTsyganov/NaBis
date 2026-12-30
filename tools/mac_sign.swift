// Developer-only utility. The private key never enters the app or the DMG.
import CryptoKit
import Foundation

enum SigningError: Error { case usage, unsafeKey, wrongKey, invalidImage }
let args = CommandLine.arguments
guard args.count == 3 || args.count == 5 else { throw SigningError.usage }
let keyFile = URL(fileURLWithPath:args[2])
if args[1] == "init", args.count == 3 {
    let key = Curve25519.Signing.PrivateKey()
    try FileManager.default.createDirectory(at:keyFile.deletingLastPathComponent(),
        withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
    let fd = open(keyFile.path, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw SigningError.unsafeKey }
    let out = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
    try out.write(contentsOf:key.rawRepresentation)
    try out.close()
    print(key.publicKey.rawRepresentation.base64EncodedString())
} else if args[1] == "sign", args.count == 5 {
    let info = try FileManager.default.attributesOfItem(atPath:keyFile.path)
    guard info[.type] as? FileAttributeType == .typeRegular,
          let mode = info[.posixPermissions] as? Int, mode & 0o077 == 0 else { throw SigningError.unsafeKey }
    let key = try Curve25519.Signing.PrivateKey(rawRepresentation:Data(contentsOf:keyFile))
    let expected = try String(contentsOfFile:args[3],encoding:.utf8).trimmingCharacters(in:.whitespacesAndNewlines)
    guard key.publicKey.rawRepresentation.base64EncodedString() == expected else { throw SigningError.wrongKey }
    let image = URL(fileURLWithPath:args[4])
    let file = try FileHandle(forReadingFrom:image)
    var hash = SHA256(), size = 0
    while let block = try file.read(upToCount:1024*1024), !block.isEmpty {
        hash.update(data:block)
        size += block.count
    }
    try file.close()
    guard size > 0, image.pathExtension == "dmg" else { throw SigningError.invalidImage }
    let digest = hash.finalize().map { String(format:"%02x", $0) }.joined()
    let message = Data("\(image.lastPathComponent)\n\(size)\n\(digest)\n".utf8)
    let signature = try key.signature(for:message)
    try signature.write(to:image.appendingPathExtension("sig"), options:.atomic)
} else { throw SigningError.usage }
