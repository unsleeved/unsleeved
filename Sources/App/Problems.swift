import Foundation

/// The code index could not be fetched, or what came back was not an index.
enum IndexDownloadError: LocalizedError {
    case notPublished, server(Int), broken
    var errorDescription: String? {
        switch self {
        case .notPublished: return "There's no code index to download yet. Try again later, or check the project page for news."
        case .server(let status): return "The download server answered with an error (\(status)). Try again later."
        case .broken: return "The download didn't look like a code index, so we kept the one you had. Try again later."
        }
    }
}

/// Something went wrong, said plainly: what failed in the title, what to do next in the message.
/// Raw system or server text never reaches people.
struct Problem: Equatable {
    enum Action { case reading, indexDownload, importing, filing, exporting }

    let title: String
    let message: String

    init(title: String, message: String) {
        self.title = title
        self.message = message
    }

    init(_ error: Error, while action: Action) {
        title = Self.title(action)
        message = Self.message(error, action)
    }

    static func title(_ action: Action) -> String {
        switch action {
        case .reading: return "Couldn't read your collection"
        case .indexDownload: return "Couldn't get the code index"
        case .importing: return "Couldn't import that file"
        case .filing: return "Couldn't file the download"
        case .exporting: return "Couldn't save the corrections"
        }
    }

    private static func message(_ error: Error, _ action: Action) -> String {
        switch error {
        case let e as DiscogsClient.APIError: return e.localizedDescription
        case let e as IndexDownloadError: return e.localizedDescription
        case let e as CollectionCSV.ImportError: return e.localizedDescription
        case let e as LibraryFiler.FilerError: return e.localizedDescription
        case is DecodingError: return "Discogs sent something we couldn't read. Try again in a little while."
        case let e as URLError: return network(e)
        case let e as CocoaError: return file(e, action)
        default:
            let ns = error as NSError
            if ns.domain == NSURLErrorDomain { return network(URLError(URLError.Code(rawValue: ns.code))) }
            if ns.domain == NSCocoaErrorDomain { return file(CocoaError(CocoaError.Code(rawValue: ns.code)), action) }
            return "Something went wrong on our side. Try again, and if it keeps happening, let us know on the project page."
        }
    }

    private static func network(_ e: URLError) -> String {
        switch e.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff:
            return "You seem to be offline. Check your internet connection and try again."
        case .timedOut:
            return "The connection timed out. Try again in a minute."
        case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed:
            return "We couldn't reach the server. Check your connection, or try again in a few minutes."
        case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid:
            return "We couldn't open a secure connection. Check your network (some public Wi-Fi blocks this) and try again."
        default:
            return "Something went wrong with the connection. Try again in a minute."
        }
    }

    private static func file(_ e: CocoaError, _ action: Action) -> String {
        switch e.code {
        case .fileReadNoPermission:
            return "Unsleeved isn't allowed to open that file. Choose it again, or drop it on the window."
        case .fileNoSuchFile, .fileReadNoSuchFile:
            return "That file isn't there any more. It may have moved."
        case .fileWriteOutOfSpace:
            return "Your disk is full. Free up some space and try again."
        case .fileWriteNoPermission, .fileWriteVolumeReadOnly:
            return action == .filing ? "Unsleeved can't write to your Roon folder. Open Roon folder and press Change… to pick another."
                                     : "Unsleeved can't write there. Choose another folder."
        default:
            return "Something went wrong with the file. Try again, or choose another one."
        }
    }
}
