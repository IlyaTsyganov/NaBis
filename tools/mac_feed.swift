import Foundation
import CryptoKit
import Network

enum SidebarFeed {
    enum Failure: Error { case invalid, noSpace, badSignature }
    typealias Update = (version: String, dmg: URL)
    typealias Progress = @Sendable (String, Int) -> Void
    private static let prefix = "NaBis-"
    private static let suffix = "-macOS-arm64.dmg"

    private struct Release: Decodable {
        let draft, prerelease: Bool
        let tag_name: String?
        let assets: [Asset]
    }

    private struct Asset: Decodable {
        let name, browser_download_url: String
        let size: Int
        let state, digest: String?

        func url(in repository: String, tag: String) -> URL? {
            let prefix = "/\(repository)/releases/download/"
            guard state == nil || state == "uploaded",
                  let url = URL(string: browser_download_url), trustedHTTPS(url),
                  url.host == "github.com", url.query == nil,
                  let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
                  parts.percentEncodedPath.hasPrefix(prefix) else { return nil }
            let path = parts.percentEncodedPath.dropFirst(prefix.count).split(separator: "/", omittingEmptySubsequences: false)
            guard path.count == 2, path[1] == name, path[0] == tag else { return nil }
            return url
        }
    }

    private struct Candidate {
        let version: String
        let order: [Int]
        let image, signature: Asset
        let url, signatureURL: URL
    }

    private static func version(_ text: String) -> [Int]? {
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        let numbers = parts.compactMap { Int($0) }
        guard parts.count == 3, numbers.count == 3, numbers.allSatisfy({ $0 >= 0 }),
              numbers.map(String.init).joined(separator: ".") == text else { return nil }
        return numbers
    }

    private static func latest(_ data: Data, repository: String, current: [Int]) throws -> Candidate? {
        var best: Candidate?
        for release in try JSONDecoder().decode([Release].self, from: data) where !release.draft && !release.prerelease {
            for image in release.assets where image.name.hasPrefix(prefix) && image.name.hasSuffix(suffix) {
                let text = String(image.name.dropFirst(prefix.count).dropLast(suffix.count))
                // Public numbering restarted at 1.0.0. Earlier tags use an unrelated sequence.
                let tag = "nabis-v" + text
                guard let order = version(text), (best?.order ?? current).lexicographicallyPrecedes(order),
                      release.tag_name == tag,
                      image.size > 0, image.size <= 2 * 1024 * 1024 * 1024,
                      let url = image.url(in: repository, tag: tag),
                      let signature = release.assets.first(where: { $0.name == image.name + ".sig" }),
                      signature.size == 64, let sigURL = signature.url(in: repository, tag: tag),
                      sigURL.absoluteString == url.absoluteString + ".sig" else { continue }
                best = Candidate(version: text, order: order, image: image, signature: signature, url: url, signatureURL: sigURL)
            }
        }
        return best
    }

    private static func reachable() async -> Bool {
        let connection = NWConnection(host: "api.github.com", port: 443, using: .tls)
        let (events, signal) = AsyncStream<Bool>.makeStream()
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready: signal.yield(true); signal.finish()
            case .failed, .waiting, .cancelled: signal.finish()
            default: break
            }
        }
        let queue = DispatchQueue.global(qos: .utility)
        queue.asyncAfter(deadline: .now() + 2) { signal.finish() }
        connection.start(queue: queue)
        defer { connection.cancel() }
        for await ready in events { return ready }
        return false
    }

    static func fetch(current: String, repository: String, publicKey: Data, into folder: URL,
                      excluding rejected: String?, progress: Progress? = nil) async throws -> Update? {
        guard !Task.isCancelled, await reachable() else { return nil }
        return try await resolve(current: current, repository: repository, publicKey: publicKey,
                                 into: folder, excluding: rejected, configuration: .ephemeral, progress: progress)
    }

    // The test harness substitutes a local URLProtocol for all three requests.
    static func resolve(current: String, repository: String, publicKey: Data, into folder: URL,
                        excluding rejected: String?, configuration: URLSessionConfiguration,
                        progress: Progress? = nil) async throws -> Update? {
        let components = repository.split(separator: "/", omittingEmptySubsequences: false)
        guard components.count == 2, components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }),
              repository.utf8.allSatisfy({ (65...90).contains($0) || (97...122).contains($0) ||
                  (48...57).contains($0) || "-._/".utf8.contains($0) }),
              let feed = URL(string: "https://api.github.com/repos/\(repository)/releases?per_page=100"),
              let order = version(current), publicKey.count == 32, folder.isFileURL else { throw Failure.invalid }
        let key = try Curve25519.Signing.PublicKey(rawRepresentation: publicKey)
        let (json, _) = try await Transfer(url: feed).run(configuration)
        guard let candidate = try latest(json, repository: repository, current: order),
              candidate.version != rejected else { return nil }
        let image = candidate.image
        let (signature, _) = try await Transfer(url: candidate.signatureURL, asset: candidate.signature).run(configuration)
        func authentic(_ digest: String) -> Bool {
            let message = "\(image.name)\n\(image.size)\n\(digest)\n"
            return key.isValidSignature(signature, for: Data(message.utf8))
        }
        // Reject an invalid signature before a large download whenever GitHub supplies the hash.
        if let digest = image.digest?.lowercased() {
            guard digest.hasPrefix("sha256:"), digest.utf8.count == 71,
                  authentic(String(digest.dropFirst(7))) else { throw Failure.badSignature }
        }
        let free = try folder.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity
        guard let free, free >= image.size + 128 * 1024 * 1024 else { throw Failure.noSpace }
        let destination = folder.appendingPathComponent(image.name)
        let partial = folder.appendingPathComponent(UUID().uuidString + ".part")
        try Data().write(to: partial, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: partial) }
        let output = try FileHandle(forWritingTo: partial)
        progress?(candidate.version, 0)
        let (_, digest) = try await Transfer(url: candidate.url, asset: image, file: output) { percent in
            progress?(candidate.version, percent)
        }.run(configuration)
        try output.synchronize()
        try output.close()
        try Task.checkCancellation()
        guard authentic(digest) else { throw Failure.badSignature }
        try FileManager.default.moveItem(at: partial, to: destination)
        return (candidate.version, destination)
    }

    private static func trustedHTTPS(_ url: URL) -> Bool {
        url.scheme == "https" && (url.port == nil || url.port == 443)
            && url.user == nil && url.password == nil && url.fragment == nil
    }

    static func allowedRedirect(_ url: URL, hops: Int) -> Bool {
        hops <= 3 && trustedHTTPS(url) &&
            ["release-assets.githubusercontent.com", "objects.githubusercontent.com",
             "github-releases.githubusercontent.com"].contains(url.host ?? "")
    }

    // All mutable transfer state belongs to the URLSession serial delegate queue.
    // Only the small JSON and signature responses are buffered in memory.
    private final class Transfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        private let url: URL
        private let asset: Asset?
        private let file: FileHandle?
        private let progress: (@Sendable (Int) -> Void)?
        private var size = 0, hops = 0
        private var received = false
        private var bytes = Data()
        private var hasher = SHA256()
        private var limit: Int { asset?.size ?? 8 * 1024 * 1024 }
        private let result = AsyncThrowingStream<(Data, String), Error>.makeStream()

        init(url: URL, asset: Asset? = nil, file: FileHandle? = nil,
             progress: (@Sendable (Int) -> Void)? = nil) {
            self.url = url
            self.asset = asset
            self.file = file
            self.progress = progress
        }

        func run(_ configuration: URLSessionConfiguration) async throws -> (Data, String) {
            try Task.checkCancellation()
            configuration.urlCache = nil
            configuration.httpCookieStorage = nil
            configuration.urlCredentialStorage = nil
            configuration.waitsForConnectivity = false
            configuration.timeoutIntervalForRequest = file == nil ? 3 : 20
            configuration.timeoutIntervalForResource = file == nil ? 4 : 3600
            let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
            request.setValue("NaBis-macOS", forHTTPHeaderField: "User-Agent")
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            let task = session.dataTask(with: request)
            task.resume()
            for try await value in result.stream { return value }
            throw CancellationError()
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            hops += 1
            guard asset != nil, let next = request.url, allowedRedirect(next, hops: hops) else {
                completionHandler(nil)
                return
            }
            completionHandler(request)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            let length = response.expectedContentLength
            guard !received, let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let final = http.url, final == url || (asset != nil && allowedRedirect(final, hops: hops)),
                  length < 0 || (asset == nil ? length <= limit : length == limit) else {
                result.continuation.finish(throwing: Failure.invalid)
                completionHandler(.cancel)
                return
            }
            received = true
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            do {
                guard received, data.count <= limit - size else { throw Failure.invalid }
                let previous = size
                size += data.count
                if let file {
                    try file.write(contentsOf: data)
                    if previous * 100 / limit != size * 100 / limit { progress?(size * 100 / limit) }
                } else { bytes.append(data) }
                hasher.update(data: data)
            } catch {
                result.continuation.finish(throwing: error)
                dataTask.cancel()
            }
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            if let error { result.continuation.finish(throwing: error); return }
            let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            guard received, asset == nil || size == limit,
                  asset?.digest == nil || asset?.digest?.lowercased() == "sha256:" + digest else {
                result.continuation.finish(throwing: Failure.invalid)
                return
            }
            result.continuation.yield((bytes, digest))
            result.continuation.finish()
        }
    }
}
