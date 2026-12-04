#!/usr/bin/env python3
"""Stage and verify licensed catalogue logo candidates without changing the app."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import struct
import sys
import time
import xml.etree.ElementTree as ET
import zlib

ROOT = Path(__file__).resolve().parents[1]
LOGO_INDEX = ROOT / "assets/market-logo-index.json"
LOGO_DIR = ROOT / "assets/market-logos"
NOTICE_FILE = "LICENSE.web3icons"
REGISTRY_NOTICES = {
    "LICENSE.aleph-cloud": ("aleph-im/aleph-cloud-docs", "MIT",
        "69351f38d5bc1e9c2ef2622f63657e2b6c9f50e5",
        "e5d94dd691ee01e3ef7f96a7cb521160f69adb29f31025291ab6c20d9e1d6f0f"),
    "LICENSE.aleo": ("AleoNet/open-source-assets", "CC0-1.0",
        "7c4b8cd9e87e89b03c6a94e9f40b68df0b8ed43d",
        "a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499"),
    "LICENSE.balancer": ("balancer/tokenlists", "MIT", "bbe8e85bd1e5e552e8a013eade26cea5d362bd1d",
        "b10dadcc193db1df8f8f4f133589facd7cb63410019d111a612626877757c50b"),
    "LICENSE.smol": ("SmolDapp/tokenAssets", "MIT", "47b5e2bb8121d9351a6be5bbdb4dbf14f04e1f6c",
        "0da1afdf49266cb2a27b6e0ca8f0167c59f44b60a830546fd7da6d40b6c44fff"),
    "LICENSE.token-icons": ("incidunt/token-icons", "MIT", "b8235a200865946372b2a85cd0a8e68d32c44c2a",
        "fcbc59252ec73f93cb16242e7a10157747058b70d561a2cec650d8dc60778263"),
    "LICENSE.chain-registry": ("cosmos/chain-registry", "CC-BY-4.0",
        "fc2cd5189e48b6d7ae67a49fada38ed558931239",
        "f5b745ef98087f531e719ee8ca6a96809444573ecc7173c6fa68eaad39b3cc3f"),
    "LICENSE.metamask": ("MetaMask/contract-metadata", "ISC",
        "b60669adb212d701d502f2727491fde7826243d6",
        "31ece466097a09d5226c3bbb06543d8f7b6881de291f5f0d4142daaadb30e324"),
}
UPSTREAM = "https://github.com/0xa3k5/web3icons"
PIN = "fa69d7cacf4c819f988523b3190c255c422acbb5"
LICENSE_SHA256 = "fcbc59252ec73f93cb16242e7a10157747058b70d561a2cec650d8dc60778263"
METADATA = "packages/common/src/metadata/tokens.json"
METADATA_SHA256 = "39d6472e3cddeaa4474c5068bc906da32c6f9bae9579000e092ead6408126965"
REVIEWED_ALIASES = {"apt-aptos": ("aptos", "APT", "Aptos"), "hive-hive": ("hive", "HIVE", "Hive")}
SVG_PATH = "packages/core/src/svgs/tokens"
SVG_NS = "http://www.w3.org/2000/svg"
NS = "{" + SVG_NS + "}"
SVG_TAGS = {
    "svg", "g", "path", "circle", "ellipse", "rect", "polygon", "polyline", "line",
    "defs", "linearGradient", "radialGradient", "stop", "clipPath", "mask",
}
DEFINITIONS = {"linearGradient", "radialGradient", "clipPath", "mask"}
SVG_ATTRIBUTES = set("""
    width height viewBox fill stroke class d id fill-rule clip-rule stroke-width
    stroke-linejoin stroke-linecap stroke-miterlimit stroke-opacity stroke-dasharray
    fill-opacity opacity x y x1 y1 x2 y2 cx cy fx fy r rx ry transform offset
    stop-color stop-opacity gradientUnits gradientTransform clip-path mask
    maskUnits maskContentUnits clipPathUnits points
""".split())
REFERENCE = re.compile(r"url\(#([A-Za-z0-9_.-]+)\)")
FILENAMES = re.compile(r"[A-Z0-9][A-Z0-9_.-]{0,40}")
CANONICAL_ID = re.compile(r"[a-z0-9][a-z0-9-]*")
ET.register_namespace("", SVG_NS)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def digest(data):
    return sha256(data).hexdigest()


def staged_files_intact(record, directory):
    if record["status"] != "staged":
        return True
    for file in record["files"].values():
        path = directory / file["file"]
        if not path.is_file() or digest(path.read_bytes()) != file["sha256"]:
            return False
    return True


def normalized_name(value):
    return "".join(char for char in value.casefold() if char.isalnum())


def address(value):
    # Hex contracts are case-insensitive. Base58 and other formats are exact.
    if re.fullmatch(r"0x[0-9a-fA-F]+", value):
        return value.lower()
    return value


def checked_svg(data):
    if len(data) > 65536 or b"<!" in data or b"<?" in data or b"&" in data:
        raise ValueError("unsafe-xml")
    try:
        tree = ET.fromstring(data.decode("utf-8"))
    except (UnicodeError, ET.ParseError) as error:
        raise ValueError("invalid-xml") from error
    if tree.tag != NS + "svg":
        raise ValueError("missing-svg-root")
    try:
        box = list(map(float, tree.attrib.get("viewBox", "").split()))
    except ValueError as error:
        raise ValueError("invalid-viewbox") from error
    if len(box) != 4 or not all(-512 <= number <= 512 for number in box) or min(box[2:]) < 1:
        raise ValueError("invalid-viewbox")
    for attribute in ("width", "height"):
        if attribute in tree.attrib:
            extent = tree.attrib[attribute]
            if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", extent) or not 1 <= float(extent) <= 512:
                raise ValueError("invalid-svg-dimensions")
    elements = list(tree.iter())
    if not 2 <= len(elements) <= 256:
        raise ValueError("invalid-element-count")
    references, definitions, identifiers = set(), set(), set()
    for element in elements:
        if not element.tag.startswith(NS) or element.tag[len(NS):] not in SVG_TAGS:
            raise ValueError("unsafe-element")
        if element.text and element.text.strip() or element.tail and element.tail.strip():
            raise ValueError("unexpected-svg-text")
        tag = element.tag[len(NS):]
        if tag == "svg" and element is not tree:
            raise ValueError("nested-svg")
        for key, value in element.attrib.copy().items():
            if key not in SVG_ATTRIBUTES or not re.fullmatch(r"[A-Za-z0-9_.#,%() +\-\s]*", value, re.ASCII):
                raise ValueError("unsafe-attribute")
            if key == "class":
                del element.attrib[key]
                continue
            if key == "id":
                if value in identifiers or not re.fullmatch(r"[A-Za-z0-9_.-]+", value):
                    raise ValueError("duplicate-or-invalid-id")
                identifiers.add(value)
                if tag in DEFINITIONS:
                    definitions.add(value)
            if "url" in value.lower():
                reference = REFERENCE.fullmatch(value)
                if key not in ("fill", "stroke", "clip-path", "mask") or not reference:
                    raise ValueError("external-or-invalid-reference")
                references.add(reference.group(1))
    if references - definitions:
        raise ValueError("missing-reference")
    for defining in elements:
        if defining.tag in {NS + tag for tag in DEFINITIONS}:
            if any("url" in value.lower() for child in defining.iter() for value in child.attrib.values()):
                raise ValueError("nested-reference")
    if not any(element.tag in {NS + "path", NS + "circle", NS + "ellipse", NS + "rect", NS + "polygon"} for element in elements):
        raise ValueError("empty-artwork")
    return ET.tostring(tree, encoding="utf-8") + b"\n"


def checked_png(data):
    """Validate a bounded, nonanimated RGBA PNG with no ancillary chunks."""
    signature = b"\x89PNG\r\n\x1a\n"
    if len(data) > 65536 or not data.startswith(signature):
        raise ValueError("invalid PNG file")
    cursor = len(signature)
    chunks = []
    while cursor + 12 <= len(data):
        size, tag = struct.unpack_from(">I4s", data, cursor)
        end = cursor + 8 + size
        if end + 4 > len(data) or tag not in (b"IHDR", b"IDAT", b"IEND"):
            raise ValueError("unexpected PNG chunk")
        payload = data[cursor + 8:end]
        if zlib.crc32(tag + payload) != struct.unpack_from(">I", data, end)[0]:
            raise ValueError("invalid PNG checksum")
        chunks.append((tag, payload))
        cursor = end + 4
    if (cursor != len(data) or len(chunks) < 3 or chunks[0][0] != b"IHDR"
            or len(chunks[0][1]) != 13 or chunks[-1] != (b"IEND", b"")
            or any(tag != b"IDAT" for tag, _ in chunks[1:-1])):
        raise ValueError("invalid PNG layout")
    width, height, depth, color, compression, filtering, interlace = struct.unpack(">IIBBBBB", chunks[0][1])
    if not (12 <= width <= 128 and 12 <= height <= 128) or (depth, color, compression, filtering, interlace) != (8, 6, 0, 0, 0):
        raise ValueError("unsupported PNG dimensions or mode")
    scanline = 1 + 4 * width
    expected = height * scanline
    try:
        decoder = zlib.decompressobj()
        raw = decoder.decompress(b"".join(payload for _, payload in chunks[1:-1]), expected + 1)
    except zlib.error as error:
        raise ValueError("invalid PNG compression") from error
    if len(raw) != expected or not decoder.eof or decoder.unused_data or any(value > 4 for value in raw[::scanline]):
        raise ValueError("unexpected PNG pixel data")
    return data


def catalogue():
    caps = read(ROOT / "assets/market-cap-snapshot.json")["assets"]
    rows = read(ROOT / "assets/reviewed-spot-logo-assets.json")
    metadata = {item["id"]: (ticker, item["name"]) for ticker, item in rows.items()}
    metadata.update({coin_id: (ticker, name) for coin_id, (_, ticker, name) in REVIEWED_ALIASES.items()})
    existing = {coin_id: info for coin_id, info in read(LOGO_INDEX).items()
                if info["source"] == "cryptocurrency-icons"}
    if len(caps) != 1000 or len(existing) != 95 or not set(existing).issubset(caps):
        raise ValueError("expected the fixed v37 catalogue and baseline icon index")
    return caps, metadata, existing


def existing_records(existing):
    records = {}
    for coin_id, info in existing.items():
        assets = ROOT / "assets/market-logos"
        records[coin_id] = {
            "status": "existing", "license": info["license"], "source": info["source"],
            "version": info["version"], "attribution": "Atomic Labs / cryptocurrency-icons",
            "identity": {"catalogueId": coin_id, "symbol": info["symbol"]},
            "files": {key: {"file": info[key], "sha256": digest((assets / info[key]).read_bytes())}
                      for key in ("file", "emblem")},
        }
    return records


def provider_match(coin_id, asset, source, chain_metadata, filenames):
    if source is None or chain_metadata is None:
        return None, "source-id-unavailable"
    symbol, name = asset
    if source["symbol"].upper() != symbol or chain_metadata["symbol"].upper() != symbol:
        return None, "ticker-conflict"
    if normalized_name(source["name"]) != normalized_name(name):
        return None, "name-conflict"
    original = {key: address(value) for key, value in chain_metadata["platforms"].items() if value}
    offered = {key: address(value) for key, value in (source.get("addresses") or {}).items() if value}
    shared = original.keys() & offered.keys()
    if (original or offered) and (not shared or any(original[key] != offered[key] for key in shared)):
        return None, "contract-unconfirmed-or-conflicting"
    key = source["filePath"].removeprefix("token:")
    if not FILENAMES.fullmatch(key) or filenames[source["filePath"]] != 1:
        return None, "ambiguous-source-file"
    return {
        "catalogueId": coin_id, "providerId": source["id"], "symbol": symbol,
        "contracts": {chain: original[chain] for chain in sorted(shared)},
        "method": "stable-id+contract" if shared else "stable-id+name",
    }, None


def candidate(coin_id, mapping, provider, platforms, filenames, upstream):
    provider_id = REVIEWED_ALIASES.get(coin_id, (coin_id,))[0]
    info, reason = provider_match(coin_id, mapping[coin_id], provider.get(provider_id), platforms.get(provider_id), filenames)
    base = {"identity": {"catalogueId": coin_id, "symbol": mapping[coin_id][0]},
            "source": UPSTREAM, "revision": PIN, "sourceLicense": UPSTREAM + "/blob/" + PIN + "/LICENCE"}
    if reason:
        return {**base, "status": "fallback", "reason": reason}, {}
    record = {**base, "identity": info}
    row = provider[provider_id]
    filename = row["filePath"].removeprefix("token:") + ".svg"
    if "branded" not in row["variants"]:
        return {**record, "status": "fallback", "reason": "branded-artwork-unavailable"}, {}
    variants = {"file": "branded", "emblem": "mono" if "mono" in row["variants"] else "branded"}
    outputs = {}
    files = {}
    for use, variant in variants.items():
        path = f"{SVG_PATH}/{variant}/{filename}"
        try:
            raw = (upstream / path).read_bytes()
            image = checked_svg(raw)
        except FileNotFoundError:
            return {**record, "status": "fallback", "reason": "source-artwork-missing"}, {}
        except ValueError as error:
            return {**record, "status": "fallback", "reason": str(error), "sourceFile": path}, {}
        content_hash = digest(image)
        outputs.setdefault(content_hash, image)
        files[use] = {"file": content_hash + ".svg", "sha256": content_hash,
                      "sourceFile": path, "sourceSha256": digest(raw)}
    return {**record, "status": "staged", "license": "MIT", "attribution": "Web3 Icons / 0xa3k5",
            "files": files}, outputs


def stage(upstream, platforms_file, output, batch_size, pilot_size):
    caps, mapping, existing = catalogue()
    missing = sorted(caps.keys() - existing.keys(), key=lambda key: (-caps[key]["usd"], key))
    if len(missing) != 905 or not set(missing).issubset(mapping):
        raise ValueError("missing canonical catalogue metadata")
    licence_bytes = (upstream / "LICENCE").read_bytes()
    if digest(licence_bytes) != LICENSE_SHA256:
        raise ValueError("unexpected source licence")
    if digest((upstream / METADATA).read_bytes()) != METADATA_SHA256:
        raise ValueError("unexpected source metadata")
    platform_rows = read(platforms_file)
    metadata = read(upstream / METADATA)
    provider = {row["id"]: row for row in metadata}
    platforms = {row["id"]: row for row in platform_rows}
    if len(provider) != len(metadata) or len(platforms) != len(platform_rows):
        raise ValueError("duplicate provider IDs")
    fingerprints = {"revision": PIN, "metadataSha256": METADATA_SHA256,
                    "platformsSha256": digest(platforms_file.read_bytes()), "pipelineSha256": digest(Path(__file__).read_bytes()),
                    "catalogueSha256": digest((ROOT / "assets/market-cap-snapshot.json").read_bytes()),
                    "reviewedIdentitiesSha256": digest((ROOT / "assets/reviewed-spot-logo-assets.json").read_bytes())}
    filenames = Counter(row["filePath"] for row in metadata)
    output.mkdir(parents=True, exist_ok=True)
    (output / "logos").mkdir(exist_ok=True)
    checkpoint_path = output / "checkpoint.json"
    checkpoint = read(checkpoint_path) if checkpoint_path.exists() else {"inputs": fingerprints, "records": {}}
    if checkpoint["inputs"] != fingerprints:
        raise ValueError("checkpoint inputs changed")
    records = checkpoint["records"]
    (output / "LICENSE.web3icons").write_bytes(licence_bytes)
    targets = [missing[i * len(missing) // pilot_size] for i in range(pilot_size)] if pilot_size else missing
    waiting = [coin_id for coin_id in targets if coin_id not in records or
               not staged_files_intact(records[coin_id], output / "logos")]
    started = time.monotonic()
    with ThreadPoolExecutor(max_workers=4) as executor:
        for index in range(0, len(waiting), batch_size):
            batch = waiting[index:index + batch_size]
            processes = executor.map(lambda coin_id: candidate(coin_id, mapping, provider, platforms, filenames, upstream), batch)
            for coin_id, (record, generated) in zip(batch, processes, strict=True):
                for sha, content in generated.items():
                    path = output / "logos" / (sha + ".svg")
                    if not path.is_file() or digest(path.read_bytes()) != sha:
                        temporary = path.with_suffix(".tmp")
                        temporary.write_bytes(content)
                        temporary.replace(path)
                records[coin_id] = record
            dump(checkpoint_path, checkpoint)
    prepared = existing_records(existing) | records
    for coin_id in missing:
        prepared.setdefault(coin_id, {"status": "pending", "identity": {"catalogueId": coin_id}})
    dump(output / "manifest.json", {coin_id: prepared[coin_id] for coin_id in sorted(caps)})
    seconds = time.monotonic() - started
    new_count = sum(records[coin_id]["status"] == "staged" for coin_id in waiting)
    print(json.dumps({"tested": len(waiting), "stagedThisRun": new_count,
                      "results": Counter(records[key]["status"] for key in targets),
                      "fallbacks": Counter(records[key]["reason"] for key in targets if records[key]["status"] == "fallback"),
                      "localProcessingSeconds": seconds}))


def verify(output):
    caps, _, existing = catalogue()
    manifest = read(output / "manifest.json")
    if digest((output / "LICENSE.web3icons").read_bytes()) != LICENSE_SHA256:
        raise ValueError("missing or changed source licence")
    if set(manifest) != set(caps) or any(row["status"] == "pending" for row in manifest.values()):
        raise ValueError("all 1000 IDs require a final staging status")
    baseline = existing_records(existing)
    count = Counter()
    contents = set()
    for coin_id, row in manifest.items():
        if not CANONICAL_ID.fullmatch(coin_id) or row["identity"]["catalogueId"] != coin_id:
            raise ValueError("unexpected catalogue identity")
        count[row["status"]] += 1
        if coin_id in baseline:
            if row != baseline[coin_id]:
                raise ValueError("original logo changed: " + coin_id)
            continue
        if row["status"] == "fallback":
            if not row.get("reason") or "files" in row:
                raise ValueError("invalid fallback: " + coin_id)
            continue
        provider_id = REVIEWED_ALIASES.get(coin_id, (coin_id,))[0]
        if row["status"] != "staged" or row["license"] != "MIT" or row["identity"]["providerId"] != provider_id:
            raise ValueError("invalid staged entry: " + coin_id)
        if set(row["files"]) != {"file", "emblem"}:
            raise ValueError("missing artwork or emblem: " + coin_id)
        for file in row["files"].values():
            sha = file["sha256"]
            if not re.fullmatch(r"[a-f0-9]{64}", sha) or file["file"] != sha + ".svg":
                raise ValueError("invalid local file: " + coin_id)
            actual = (output / "logos" / file["file"]).read_bytes()
            if digest(actual) != sha or checked_svg(actual) != actual:
                raise ValueError("unsafe or changed local file: " + coin_id)
            contents.add(file["file"])
    if contents != {path.name for path in (output / "logos").iterdir()}:
        raise ValueError("unused or missing staged images")
    print(json.dumps({"catalogue": len(manifest), **count, "uniqueLocalFiles": len(contents),
                      "localSvgBytes": sum((output / "logos" / name).stat().st_size for name in contents)}))
    return manifest


def registry_logos(directory, primary, mapping):
    rows = read(directory / "manifest.json")
    notices = {}
    for coin_id, row in rows.items():
        repository, license, revision, notice_digest = REGISTRY_NOTICES[row["notice"]]
        identity = row["identity"]
        if not CANONICAL_ID.fullmatch(coin_id) or primary.get(coin_id, {}).get("status") != "fallback":
            raise ValueError("registry logo would replace an existing result: " + coin_id)
        if (row["status"] != "staged" or identity["catalogueId"] != coin_id
                or (identity["symbol"], normalized_name(identity["name"]))
                != (mapping[coin_id][0], normalized_name(mapping[coin_id][1]))):
            raise ValueError("registry identity mismatch: " + coin_id)
        prefix = f"https://raw.githubusercontent.com/{repository}/{revision}/"
        if row["license"] != license or row["revision"] != revision or not row["source"].startswith(prefix):
            raise ValueError("unapproved registry source: " + coin_id)
        if row["notice"] not in notices:
            notice = (directory / row["notice"]).read_bytes()
            if digest(notice) != notice_digest:
                raise ValueError("unexpected registry license: " + row["notice"])
            notices[row["notice"]] = notice
        if set(row["files"]) != {"file", "emblem"}:
            raise ValueError("missing registry artwork: " + coin_id)
        for role, file in row["files"].items():
            sha = file["sha256"]
            is_png = role == "file" and file["file"].endswith(".png")
            extension, validate = (".png", checked_png) if is_png else (".svg", checked_svg)
            if not re.fullmatch(r"[a-f0-9]{64}", sha) or file["file"] != sha + extension:
                raise ValueError("invalid registry file name: " + coin_id)
            data = (directory / "logos" / file["file"]).read_bytes()
            if digest(data) != sha or validate(data) != data:
                raise ValueError("unsafe or changed registry artwork: " + coin_id)
    return rows, notices


def integrate(output, *, check_only=False):
    manifest = verify(output)
    _, mapping, legacy = catalogue()
    index = dict(legacy)
    writes = {}
    rows = [(output, coin_id, row) for coin_id, row in manifest.items() if row["status"] == "staged"]
    for batch in ("registry-pilot", "sprint-pilot", "raster-pilot", "cross-chain", "issuer-batch", "format-followup"):
        registry = output / batch
        if registry.is_dir():
            additions, notices = registry_logos(registry, manifest, mapping)
            rows.extend((registry, coin_id, row) for coin_id, row in additions.items())
            writes.update({LOGO_DIR / name: data for name, data in notices.items()})
    for directory, coin_id, row in rows:
        symbol = row["identity"]["symbol"]
        if symbol != mapping[coin_id][0]:
            raise ValueError("staged symbol mismatch: " + coin_id)
        entry = {"symbol": symbol, "source": row["source"], "license": row["license"],
                 "version": row["revision"], "attribution": row["attribution"],
                 "notice": row.get("notice", NOTICE_FILE)}
        if coin_id in index:
            raise ValueError("duplicate catalogue logo: " + coin_id)
        if directory != output:
            entry["licenseSource"] = row["licenseSource"]
            if "sourceMember" in row:
                entry["sourceMember"] = row["sourceMember"]
            edits = row.get("artworkEdits")
            if edits and edits.get("rasterTrace"):
                entry["changes"] = "Normalized PNG and traced the original mark for the sphere emblem."
            elif edits and edits["monochromeUpstream"]:
                entry["emblemSource"] = row["files"]["emblem"]["source"]
                entry["changes"] = "Normalized SVG and used the upstream monochrome emblem."
            elif row["files"]["file"] != row["files"]["emblem"]:
                entry["changes"] = ("Normalized SVG and removed the backdrop layer from the sphere emblem."
                                    if edits is None else "Normalized SVG and removed the backdrop from the sphere emblem.")
            else:
                entry["changes"] = "Normalized SVG."
        for kind in ("file", "emblem"):
            source = row["files"][kind]
            suffix = Path(source["file"]).suffix if kind == "file" else "-emblem.svg"
            name = coin_id + suffix
            entry[kind] = name
            entry[kind + "Sha256"] = source["sha256"]
            writes[LOGO_DIR / name] = (directory / "logos" / source["file"]).read_bytes()
        index[coin_id] = entry
    writes[LOGO_DIR / NOTICE_FILE] = (output / NOTICE_FILE).read_bytes()
    if check_only:
        if read(LOGO_INDEX) != index or any(not file.is_file() or file.read_bytes() != data
                                           for file, data in writes.items()):
            raise ValueError("published logo assets differ from the reviewed manifest")
    else:
        active = read(LOGO_INDEX)
        if any(index.get(coin_id) != entry for coin_id, entry in active.items()):
            raise ValueError("integration would change an active logo")
        for file, data in writes.items():
            file.write_bytes(data)
        dump(LOGO_INDEX, index)
    print(json.dumps({"logos": len(index), "fallback": len(manifest) - len(index),
                      "verifiedFiles": len(writes)}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--baseline", action="store_true")
    group.add_argument("--verify", action="store_true")
    group.add_argument("--integrate", action="store_true")
    group.add_argument("--verify-integrated", action="store_true")
    group.add_argument("--upstream", type=Path)
    parser.add_argument("--platforms", type=Path)
    parser.add_argument("--batch", type=int, default=150, choices=range(100, 201), metavar="100–200")
    parser.add_argument("--pilot", type=int, choices=range(30, 51), metavar="30–50")
    args = parser.parse_args()
    if args.baseline:
        caps, _, _ = catalogue()
        existing = read(LOGO_INDEX)
        print(json.dumps({"catalogue": len(caps), "existing": len(existing), "remaining": len(caps) - len(existing)}))
        return int(len(existing) < len(caps))
    if args.verify:
        verify(args.out)
    elif args.integrate or args.verify_integrated:
        integrate(args.out, check_only=args.verify_integrated)
    else:
        if args.platforms is None:
            parser.error("--upstream requires --platforms")
        stage(args.upstream, args.platforms, args.out, args.batch, args.pilot)
    return 0


if __name__ == "__main__":
    sys.exit(main())
