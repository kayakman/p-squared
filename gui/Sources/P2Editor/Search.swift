import Foundation

/// Search over preset names and their contents (module types, models, user files).
enum PresetSearch {
    /// Words that also find a module type, so "ampli", "pantalla" or "filtro" work.
    static let aliases: [String: [String]] = [
        "drive": ["drive", "overdrive", "distorsion", "fuzz", "boost", "od"],
        "amp": ["amp", "ampli", "amplificador", "preamp", "pre-amp", "cabezal"],
        "cab": ["cab", "pantalla", "altavoz", "caja", "ir", "gir"],
        "dyna": ["dyna", "dinamica", "compresor", "comp", "puerta", "gate", "noise"],
        "filter": ["filter", "filtro", "wah"],
        "mod": ["mod", "modulacion", "chorus", "flanger", "phaser", "tremolo", "vibrato"],
        "delay": ["delay", "eco", "retardo"],
        "reverb": ["reverb", "reverberacion", "reverbe"],
        "eq": ["eq", "ecualizador", "ecualizacion"],
        "entire": ["entire", "ampli completo", "gnr"],
    ]

    static func normalize(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "es")).lowercased()
    }

    /// Searchable text of one module.
    static func terms(_ m: Module, catalog: Catalog?) -> String {
        let key = catalog?.module(m.type)?.key ?? ""
        let parts = [m.module, m.model, m.userFile ?? "", m.userSlot.map { "fichero \($0)" } ?? ""] + (aliases[key] ?? [])
        return normalize(parts.joined(separator: " "))
    }

    static let aliasWords: Set<String> = {
        var words = Set<String>()
        for list in aliases.values {
            for alias in list {
                for w in alias.split(separator: " ") { words.insert(String(w)) }
            }
        }
        return words
    }()

    /// Whether a preset matches, and the modules that explain it (empty if the name alone matched).
    /// Every word must appear in the name/slot or in the modules. When the query names a module
    /// type ("ampli mark", "filtro wah"), the remaining words must be in that same module;
    /// otherwise words may come from different modules ("plx svt810").
    static func match(_ p: PresetName, detail: Preset?, catalog: Catalog?, query: String) -> (matches: Bool, why: [Module]) {
        let words = normalize(query).split(separator: " ").map(String.init)
        if words.isEmpty { return (true, []) }
        let head = normalize("\(p.slot) \(p.name) banco \(p.bank)")
        let rest = words.filter { !head.contains($0) }
        if rest.isEmpty { return (true, []) }
        let modules = detail?.chain ?? []
        let texts = modules.map { terms($0, catalog: catalog) }
        // One module holding every remaining word.
        let whole = texts.indices.filter { i in rest.allSatisfy { texts[i].contains($0) } }
        if !whole.isEmpty { return (true, whole.map { modules[$0] }) }
        if rest.contains(where: aliasWords.contains) { return (false, []) }
        var why = Set<Int>()
        for w in rest {
            let hits = texts.indices.filter { texts[$0].contains(w) }
            if hits.isEmpty { return (false, []) }
            hits.forEach { why.insert($0) }
        }
        return (true, why.sorted().map { modules[$0] })
    }
}
