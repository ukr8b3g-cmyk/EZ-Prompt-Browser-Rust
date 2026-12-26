// Extracted from EZ Prompt Viewer 1.3.0 under the adjacent MIT license.
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const latin1Decoder = new TextDecoder("latin1", { fatal: false });
    const utf16leDecoder = new TextDecoder("utf-16le", { fatal: false });
    const utf16beDecoder = new TextDecoder("utf-16be", { fatal: false });

// Generation records exported by the batch worker, without changing the prompt string.
// PNG retains standard text keys. Read the private records only at known container offsets.
function exportedRecords(bytes){
  const n=bytes.length,d=new DataView(bytes.buffer,bytes.byteOffset,n);
  if(n<18)return;
  const match=(i,s)=>i>=0&&i+s.length<=n&&ascii(bytes,i,s.length)===s;
  let raw;
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes[3]===254&&match(6,'EZPB1:')){
    const parts=[];let size=0;
    for(let at=2;at+10<=n&&bytes[at]===255&&bytes[at+1]===254&&match(at+4,'EZPB1:');){
      const end=at+2+d.getUint16(at+2);
      if(end<=at+10||end>n||(size+=end-at-10)>24*1024*1024)return;
      parts.push(bytes.subarray(at+10,end));at=end;
    }
    raw=new Uint8Array(size);let offset=0;
    for(const part of parts){raw.set(part,offset);offset+=part.length}
  }else if(match(0,'RIFF')&&match(8,'WEBP')){
    for(let i=12;i+8<=n;){
      const len=d.getUint32(i+4,true);
      if(match(i,'EZMD')){raw=bytes.subarray(i+8,i+8+len);break}
      i+=8+len+(len&1);
    }
  }else if(match(0,'II')&&bytes[2]===42){
    const base=d.getUint32(4,true);if(base+2>n)return;
    for(let i=base+2,last=Math.min(n,i+12*d.getUint16(base,true));i+12<=last;i+=12){
      if(d.getUint16(i,true)!==270)continue;
      const pos=d.getUint32(i+8,true);
      if(match(pos,'EZPB1:'))raw=bytes.subarray(pos+6,pos+d.getUint32(i+4,true)-1);
      break;
    }
  }else if(match(0,'BM')&&match(n-6,'EZPB1:')){
    const len=d.getUint32(n-10,true);
    if(len<=n-10)raw=bytes.subarray(n-10-len,n-10);
  }
  if(!raw?.length||raw.length>24*1024*1024)return;
  try{
    const entries=JSON.parse(decoder.decode(raw));
    if(Array.isArray(entries)&&entries.length&&entries.length<=128&&entries.every(r=>typeof r?.label==='string'&&typeof r.value==='string'))return entries;
  }catch{}
}

    function parseMetadata(bytes, file) {
      const embedded = bytes[0]===137 ? undefined : exportedRecords(bytes);
      const records = embedded || [];
      const detected = [];
      const type = detectType(bytes, file.name);

      if (type === "png") parsePng(bytes, records);
      if (type === "jpeg") parseJpeg(bytes, records);
      if (type === "webp") parseWebp(bytes, records);
      if (type === "avif" || type === "heif" || type === "isobmff") parseIsoBmff(bytes, records);

      // Only skip the recovery scan when a trusted container record is complete.
      // A workflow reconstruction alone must not mask a saved execution graph.
      let normalized = records.length ? normalizeRecords(records) : null;
      const source = normalized?.provenance;
      const complete = normalized?.positive && /(?:^|[,\r\n])\s*Seed:\s*[+-]?\d+(?=\s*(?:[,\r\n]|$))/i.test(normalized.settings);
      const trusted = source?.kind === "saved-graph" ||
        (source?.kind === "saved-parameters" && isTrustedA1111TextRecord({label: source.source}));
      if (!embedded && (!complete || !trusted || normalized.warnings.length)) {
        const count = records.length;
        addStringScan(bytes, records);
        if (!normalized || records.length !== count) normalized = normalizeRecords(records);
        if (bytes.length > 16 * 1024 * 1024) normalized.warnings.push("Fallback text scan limited to the first and last 8 MiB; structured container metadata is still checked.");
      }

      if (normalized.positive) detected.push("Positive");
      if (normalized.negative) detected.push("Negative");
      if (normalized.settings) detected.push("Settings");
      if (normalized.bbox.length) detected.push("BBox");
      if (normalized.prompt) detected.push("ComfyUI prompt");
      if (normalized.workflow) detected.push("ComfyUI workflow");
      if (normalized.a1111) detected.push("A1111 parameters");
      if (normalized.xmp) detected.push("XMP");
      if (normalized.exif) detected.push("EXIF");

      return { ...normalized, camera:records.camera||{}, records, detected };
    }

    function metadataPayload(bytes, start, end, records, label) {
      const length = end - start;
      const used = records.metadataBytes || 0;
      if (length > 8 * 1024 * 1024 || used + length > 16 * 1024 * 1024 || records.length >= 128) {
        if (!records.some(record => record.warning === "Structured metadata exceeds the per-record or total decode limit.")) records.push({ label, value: "", warning: "Structured metadata exceeds the per-record or total decode limit." });
        return null;
      }
      records.metadataBytes = used + length;
      return bytes.subarray(start, end);
    }

    function parsePng(bytes, records) {
      if (!startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return;
      let offset = 8;
      while (offset + 12 <= bytes.length) {
        const length = readU32(bytes, offset);
        const type = ascii(bytes, offset + 4, 4);
        const start = offset + 8;
        const end = start + length;
        if (end > bytes.length) break;
        if (type === "eXIf") cameraTags(bytes.subarray(start,end),records);
        if (type === "tEXt") {
          const nul = bytes.indexOf(0, start);
          if (nul > start && nul < end) {
            const label = `PNG ${ascii(bytes, start, nul - start)}`;
            const payload = metadataPayload(bytes, nul + 1, end, records, label);
            if (payload) records.push({ label, value: decodeMetadataText(payload) });
          }
        }
        if (type === "iTXt") {
          const payload = metadataPayload(bytes, start, end, records, "PNG iTXt");
          if (payload) records.push({ label: "PNG iTXt", value: decoder.decode(payload).replace(/\0/g, "\n") });
        }
        offset = end + 4;
      }
    }

    function parseJpeg(bytes, records) {
      if (!startsWith(bytes, [0xff, 0xd8])) return;
      let offset = 2;
      while (offset + 4 < bytes.length && bytes[offset] === 0xff) {
        const marker = bytes[offset + 1];
        const length = readU16(bytes, offset + 2);
        const start = offset + 4;
        const end = offset + 2 + length;
        if (length < 2 || end > bytes.length) break;
        if(marker===0xfe&&ascii(bytes,start,6)==='EZPB1:'){offset=end;continue;}
        const segment = metadataPayload(bytes, start, end, records, "JPEG");
        if (!segment) { offset = end; continue; }
        const text = decodeMetadataText(segment);
        if (marker === 0xe1 && text.startsWith("Exif")) records.push({ label: "JPEG EXIF", value: text });
        if (marker === 0xe1) addDecodedExifRecords("JPEG EXIF", segment, records);
        if (marker === 0xe1 && text.includes("xmpmeta")) records.push({ label: "JPEG XMP", value: text });
        if (marker === 0xfe) records.push({ label: "JPEG Comment", value: text });
        offset = end;
      }
    }

    function parseWebp(bytes, records) {
      if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return;
      let offset = 12;
      while (offset + 8 <= bytes.length) {
        const type = ascii(bytes, offset, 4);
        const length = readU32LE(bytes, offset + 4);
        const start = offset + 8;
        const end = start + length;
        if (end > bytes.length) break;
        if (type === "EXIF" || type === "XMP ") {
          const payload = metadataPayload(bytes, start, end, records, `WEBP ${type.trim()}`);
          if (payload) {
            records.push({ label: `WEBP ${type.trim()}`, value: decodeMetadataText(payload) });
            if (type === "EXIF") addDecodedExifRecords("WEBP EXIF", payload, records);
          }
        }
        offset = end + (length % 2);
      }
    }

    function addDecodedExifRecords(label, bytes, records) {
      cameraTags(bytes,records);
      const userComment = parseExifUserComment(bytes);
      if (userComment) records.push({ label: `${label} UserComment`, value: userComment });

      const bounded = bytes.subarray(0, 8 * 1024 * 1024);
      const utf8 = decoder.decode(bounded);
      const latin = latin1Decoder.decode(bounded);
      const variants = [utf8, latin, utf16leDecoder.decode(bounded), utf16beDecoder.decode(bounded), deNullText(utf8), deNullText(latin)];
      for (const value of variants) {
        if (looksUseful(value) && !records.some((record) => record.value === value)) {
          records.push({ label: `${label} decoded`, value: metadataText(value) });
        }
      }
    }

    function cameraTags(bytes,records) {
      const at=bytes[0]===69 && ascii(bytes,0,6)==="Exif\0\0"?6:0;
      if(bytes.length<at+8)return;
      const order=ascii(bytes,at,2);if(order!=='II'&&order!=='MM')return;
      const d=new DataView(bytes.buffer,bytes.byteOffset+at,bytes.length-at),le=order==='II';
      const u16=i=>d.getUint16(i,le),u32=i=>d.getUint32(i,le);
      if(u16(2)!==42)return;
      const fields=records.camera||{},tags={271:'メーカー',272:'機種',36867:'撮影日時',42036:'レンズ',33434:'露出時間',33437:'絞り',34855:'ISO',37386:'焦点距離',274:'画像の向き'};
      function directory(offset,sub){
        if(offset<8||offset+2>d.byteLength)return;
        const count=u16(offset);
        if(offset+2+count*12>d.byteLength)return;
        for(let i=0;i<count;i++){
          const pos=offset+2+i*12,tag=u16(pos),type=u16(pos+2),n=u32(pos+4);
          if(tag===34665&&!sub&&type===4&&n===1){directory(u32(pos+8),true);continue;}
          if(!tags[tag]||!n)continue;
          // ComfyUI's WebP writer stores prompt/workflow JSON in TIFF Make and Model.
          if(type===2 && (tag===271||tag===272||tag===42036)){
            const start=n<=4?pos+8:u32(pos+8);
            if(n>8*1024*1024||start+n>d.byteLength)continue;
            const text=decoder.decode(bytes.subarray(at+start,at+start+n)).replace(/\0+$/,'').trim();
            const graph=/^(prompt|workflow)\s*:\s*([\s\S]+)$/i.exec(text);
            if(graph){records.push({label:graph[1],value:graph[2]});continue;}
            if(/^[{[]/.test(text)||/[\r\n]/.test(text))continue;
          }
          if(n>4096)continue;
          const unit=({2:1,3:2,4:4,5:8})[type];if(!unit)continue;
          const p=unit*n<=4?pos+8:u32(pos+8);if(p+unit*n>d.byteLength)continue;
          let v;
          if(type===2)v=decoder.decode(bytes.subarray(at+p,at+p+n)).replace(/\0.*$/s,'').trim();
          else if(type===3)v=u16(p);else if(type===4)v=u32(p);
          else{const a=u32(p),b=u32(p+4);if(!b)continue;
            v=tag===33434&&a>0&&a<b?'1/'+Math.round(b/a)+' s':Number((a/b).toFixed(3))+(tag===33434?' s':tag===37386?' mm':'');
            if(tag===33437)v='f/'+v;
          }
          if(v!=='')fields[tags[tag]]=String(v);
        }
      }
      directory(u32(4),false);records.camera=fields;
    }
    function parseExifUserComment(bytes) {
      const exifStart = findExifTiffStart(bytes);
      if (exifStart < 0 || exifStart + 8 >= bytes.length) return "";

      const little = ascii(bytes, exifStart, 2) === "II";
      const read16 = (offset) => little ? (bytes[offset] | (bytes[offset + 1] << 8)) : readU16(bytes, offset);
      const read32 = (offset) => little ? readU32LE(bytes, offset) : readU32(bytes, offset);
      if (read16(exifStart + 2) !== 42) return "";

      const firstIfd = exifStart + read32(exifStart + 4);
      const exifIfdOffset = findIfdTagValue(bytes, firstIfd, 0x8769, read16, read32, exifStart);
      if (!exifIfdOffset) return "";

      const userComment = findIfdTag(bytes, exifIfdOffset, 0x9286, read16, read32, exifStart);
      if (!userComment) return "";

      if (userComment.offset < 0 || userComment.offset + userComment.count > bytes.length || userComment.count > 8 * 1024 * 1024) return "";
      const raw = bytes.subarray(userComment.offset, userComment.offset + userComment.count);
      return decodeExifUserComment(raw, little);
    }

    function findExifTiffStart(bytes) {
      const header = "Exif\0\0";
      for (let i = 0; i + header.length + 8 < bytes.length; i++) {
        if (bytes[i] === 0x45 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x69 &&
            bytes[i + 3] === 0x66 && bytes[i + 4] === 0 && bytes[i + 5] === 0) return i + header.length;
      }
      if (ascii(bytes, 0, 2) === "II" || ascii(bytes, 0, 2) === "MM") return 0;
      return -1;
    }

    function findIfdTagValue(bytes, ifdOffset, tagId, read16, read32, tiffStart) {
      const tag = findIfdTag(bytes, ifdOffset, tagId, read16, read32, tiffStart);
      return tag ? tag.value : 0;
    }

    function findIfdTag(bytes, ifdOffset, tagId, read16, read32, tiffStart) {
      if (ifdOffset <= 0 || ifdOffset + 2 > bytes.length) return null;
      const count = read16(ifdOffset);
      for (let i = 0; i < count; i++) {
        const entry = ifdOffset + 2 + i * 12;
        if (entry + 12 > bytes.length) break;
        const tag = read16(entry);
        if (tag !== tagId) continue;

        const type = read16(entry + 2);
        const itemCount = read32(entry + 4);
        const bytesPerItem = ({ 1: 1, 2: 1, 3: 2, 4: 4, 7: 1 })[type] || 1;
        const byteCount = itemCount * bytesPerItem;
        const valueOrOffset = read32(entry + 8);
        const offset = byteCount <= 4 ? entry + 8 : tiffStart + valueOrOffset;
        return { type, count: byteCount, offset, value: tiffStart + valueOrOffset };
      }
      return null;
    }

    function decodeMetadataText(bytes) {
      // ComfyUI commonly writes UTF-8 in Latin-1-capable containers. Prefer it
      // only if valid, preserving the container's Latin-1 fallback otherwise.
      try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { return latin1Decoder.decode(bytes); }
    }

    function decodeExifUserComment(bytes, littleEndian = true) {
      if (!bytes.length) return "";
      const prefix = ascii(bytes, 0, Math.min(8, bytes.length));
      const body = bytes.subarray(8);
      if (prefix.startsWith("UNICODE")) {
        if (startsWith(body, [0xfe, 0xff])) return cleanMetadataText(utf16beDecoder.decode(body));
        if (startsWith(body, [0xff, 0xfe])) return cleanMetadataText(utf16leDecoder.decode(body));
        const le = utf16leDecoder.decode(body);
        const be = utf16beDecoder.decode(body);
        const marker = /(?:Negative prompt:|Steps:|"prompt"\s*:|"class_type"\s*:)/i;
        if (marker.test(le) !== marker.test(be)) return cleanMetadataText(marker.test(le) ? le : be);
        return cleanMetadataText(littleEndian ? le : be);
      }
      if (prefix.startsWith("ASCII")) return cleanMetadataText(decodeMetadataText(body));
      const utf8 = cleanMetadataText(decodeMetadataText(bytes));
      if (looksUseful(utf8)) return utf8;
      const noNull = cleanMetadataText(deNullText(latin1Decoder.decode(bytes)));
      return looksUseful(noNull) ? noNull : "";
    }

    function parseIsoBmff(bytes, records) {
      const limited = walkBoxes(bytes, 0, bytes.length, "", (box) => {
        if (["Exif", "mime", "xml ", "uuid", "mdat", "ilst", "data"].includes(box.type)) {
          const payload = metadataPayload(bytes, box.dataStart, box.end, records, `ISOBMFF ${box.type}`);
          if (!payload) return;
          const text = decodeMetadataText(payload);
          if (looksUseful(text)) records.push({ label: `ISOBMFF ${box.path}/${box.type}`, value: cleanMetadataText(text) });
        }
      });
      if (limited) records.push({ label: "ISOBMFF limits", value: "", warning: "Container traversal reached its depth or box-count limit." });
    }

    function walkBoxes(bytes, start, end, path, visit) {
      const stack = [{start, end, path, depth: 0}];
      let visited = 0;
      let limited = false;
      while (stack.length && visited < 10000) {
        const frame = stack.pop();
        let offset = frame.start;
        while (offset + 8 <= frame.end && visited++ < 10000) {
          let size = readU32(bytes, offset);
          const type = ascii(bytes, offset + 4, 4);
          let header = 8;
          if (size === 1 && offset + 16 <= frame.end) { size = Number(readU64(bytes, offset + 8)); header = 16; }
          if (size === 0) size = frame.end - offset;
          const boxEnd = offset + size;
          if (!Number.isSafeInteger(size) || size < header || boxEnd > frame.end) break;
          const box = {type, start: offset, dataStart: offset + header, end: boxEnd, path: frame.path};
          visit(box);
          if (["meta", "moov", "trak", "mdia", "minf", "dinf", "stbl", "edts", "udta", "iprp", "ipco", "iinf", "iloc", "iref", "pitm"].includes(type)) {
            if (frame.depth >= 64) limited = true;
            else stack.push({start: offset + header + (type === "meta" ? 4 : 0), end: boxEnd, path: `${frame.path}/${type}`, depth: frame.depth + 1});
          }
          offset = boxEnd;
        }
      }
      return limited || stack.length > 0 || visited >= 10000;
    }

    function addStringScan(bytes, records) {
      // Container metadata is read independently. Fallback scans are capped to the
      // first/last 8 MiB so large compressed image payloads cannot multiply memory.
      const limit = 8 * 1024 * 1024;
      const slices = bytes.length <= limit * 2 ? [bytes] : [bytes.subarray(0, limit), bytes.subarray(bytes.length - limit)];
      const known = new Set(records.map(record => typeof record.value === "string" ? record.value : JSON.stringify(record.value)));
      let candidateCharacters = [...known].reduce((sum, value) => sum + (value?.length || 0), 0);
      for (const slice of slices) {
        const decoders = [["utf-8", decoder], ["latin1", latin1Decoder], ["utf-16le", utf16leDecoder], ["utf-16be", utf16beDecoder]];
        const scanned = new Set();
        for (const [encoding, textDecoder] of decoders) {
          const text = textDecoder.decode(slice);
          if (scanned.has(text)) continue;
          scanned.add(text);
          const candidates = [
            ...extractJsonAround(text, "workflow"), ...extractJsonAround(text, "prompt"),
            ...extractPrefixedJson(text, "workflow"), ...extractPrefixedJson(text, "prompt"),
            ...extractA1111(text), ...extractA1111(deNullText(text)),
          ];
          for (const candidate of candidates) {
            if (!known.has(candidate.value)) {
              if (candidateCharacters + candidate.value.length > 16 * 1024 * 1024 || records.length >= 128) {
                if (!records.some(record => record.label === "Scan limits")) records.push({ label: "Scan limits", value: "", warning: "Fallback candidate metadata reached its total size or record-count limit." });
                continue;
              }
              candidateCharacters += candidate.value.length;
              known.add(candidate.value);
              records.push({ ...candidate, encoding });
            }
          }
        }
      }
    }

    // Parse complete bounded metadata first; display trimming must not corrupt JSON.
    function metadataText(value) {
      try {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        return typeof text === "string" && text.length <= 8 * 1024 * 1024 ? text.trim() : "";
      } catch { return ""; }
    }

    function recordPriority(record) {
      const label = String(record.label || "");
      if (/^Scan\b/i.test(label)) {
        const invalid = typeof record.value === "string" && record.value.includes("\uFFFD");
        return invalid ? -20 : ({ "utf-8": 4, "utf-16le": 2, "utf-16be": 2, latin1: 1 }[record.encoding] || 0);
      }
      if (isDecodedUserCommentRecord(record)) return 40;
      if (/decoded/i.test(label)) return 10;
      if (/^(PNG|JPEG Comment)/i.test(label)) return 50;
      return 20;
    }

    function normalizeRecords(records) {
      const result = { prompt: "", workflow: "", a1111: "", positive: "", negative: "", settings: "", xmp: "", exif: "", provenance: null, warnings: [], bbox: [] };
      const candidates = [];
      const ordered = records.map((record, index) => ({record, index, priority: recordPriority(record)}))
        .sort((a, b) => b.priority - a.priority || a.index - b.index);
      const hasDecodedA1111 = records.some(record => isDecodedUserCommentRecord(record) && /(?:^|[\n\r\x00])(?:Negative prompt:|Steps:)/i.test(metadataText(record.value)));
      for (const {record, index, priority} of ordered) {
        if (record.warning) result.warnings.push(record.warning);
        const raw = metadataText(record.value);
        if (!raw) {
          if (record.value) result.warnings.push(`Metadata record exceeds the 8 MiB parse limit: ${record.label}`);
          continue;
        }
        const parsed = tryJson(raw);
        // A declared parameters record was already bounded by metadataText. The
        // shorter recovery preview must not discard the tail containing the seed.
        const trusted = isTrustedA1111TextRecord(record);
        const clean = trusted ? cleanMetadataText(raw) : trimBinaryText(raw);
        if (/xmp/i.test(record.label) && !result.xmp) result.xmp = clean;
        if (/exif/i.test(record.label) && !result.exif) result.exif = clean;
        const addGraph = (graph) => {
          if (!looksLikeComfyGraphObject(graph)) return false;
          const data = extractComfyPromptData(graph);
          const compilers = (data.provenance || []).map(({compilerVersion, compilerSource, kind}) => ({compilerVersion, source: compilerSource, kind}));
          const reconstructed = compilers.some(item => item.kind === "reconstructed");
          candidates.push({ ...data, bboxSource: "api", prompt: pretty(graph), score: 500 + priority, index,
            provenance: { kind: reconstructed ? "reconstructed" : "saved-graph", source: record.label, encoding: record.encoding || null, compilers },
            warnings: [...(data.warnings || []), ...(reconstructed ? ["Designer text is reconstructed with the pinned compiler; metadata does not verify the compiler used at image generation."] : [])] });
          return true;
        };
        const addWorkflow = (workflow) => {
          if (!workflow || !Array.isArray(workflow.nodes)) return;
          if (!result.workflow) result.workflow = pretty(workflow);
          if (typeof WorkflowAdapter !== "undefined") {
            const adapted = WorkflowAdapter.toGraph(workflow);
            const data = extractComfyPromptData(adapted.graph);
            if (data.positiveResolved || data.negativeResolved || data.positive || data.negative || data.settings || data.warnings.length || data.bbox.length) {
              const compilers = (data.provenance || []).map(({compilerVersion, compilerSource, kind}) => ({compilerVersion, source: compilerSource, kind}));
              candidates.push({ ...data, bboxSource: "workflow", score: (data.positiveResolved || data.positive || data.negative ? 300 : 200) + priority, index,
                provenance: { kind: "workflow-reconstructed", source: record.label, compilers },
                warnings: [...adapted.warnings, ...data.warnings, "Workflow reconstruction describes saved state, not a verified snapshot of generated prompt output."] });
            } else result.warnings.push(...adapted.warnings);
          }
        };
        const graphFound = addGraph(parsed) || addGraph(parsed?.prompt);
        addWorkflow(parsed);
        if (parsed?.workflow) addWorkflow(parsed.workflow);
        if (/workflow/i.test(record.label) && !result.workflow) result.workflow = pretty(parsed || clean);
        if (/prompt/i.test(record.label) && !result.prompt) result.prompt = pretty(parsed || clean);
        if (parsed?.prompt && !result.prompt) result.prompt = pretty(parsed.prompt);
        const skipRawExif = hasDecodedA1111 && isRawExifFallbackRecord(record);
        if (!graphFound && !skipRawExif && /(?:^|[\n\r\x00])(?:Negative prompt:|Steps:|Sampler:|CFG scale:|Seed:)/i.test(raw)) {
          const split = splitA1111(clean, { preservePositiveStart: trusted });
          if (!trusted && looksLikeBinaryJunk(split.positive)) split.positive = "";
          candidates.push({ ...split, a1111: clean, score: 400 + priority, index,
            provenance: { kind: "saved-parameters", source: record.label, encoding: record.encoding || null }, warnings: [] });
        }
      }
      // A candidate is a complete record, never a field-by-field mixture of images/encodings.
      candidates.sort((a, b) => b.score - a.score || a.index - b.index);
      const selected = candidates[0];
      const apiBBox = candidates.find(candidate => candidate.bboxSource === "api")?.bbox || [];
      const workflowBBox = candidates.find(candidate => candidate.bboxSource === "workflow")?.bbox || [];
      for (const layout of apiBBox) {
        const alternate = workflowBBox.find(value => value.id === layout.id && value.kind === layout.kind);
        result.bbox.push({ layout, source: "api", alternate: alternate && JSON.stringify(alternate) !== JSON.stringify(layout) ? alternate : null });
      }
      // Without a matching export ID a workflow layout is only attributable when the saved graph has no BBox path.
      if (!apiBBox.length) for (const layout of workflowBBox) result.bbox.push({ layout, source: "workflow", alternate: null });
      if (selected) {
        for (const key of ["positive", "negative", "settings"]) result[key] = selected[key] || "";
        if (selected.prompt) result.prompt = selected.prompt;
        if (selected.a1111) result.a1111 = selected.a1111;
        result.resourceFields = selected.resourceFields;
        result.provenance = selected.provenance;
        result.warnings.push(...selected.warnings);
      }
      return result;
    }

    function isDecodedUserCommentRecord(record) {
      return /\bUserComment\b/i.test(String(record?.label || ""));
    }

    function isTrustedA1111TextRecord(record) {
      const label = String(record?.label || "");
      return isDecodedUserCommentRecord(record) ||
        /^PNG parameters$/i.test(label) ||
        /^JPEG Comment$/i.test(label);
    }

    function isRawExifFallbackRecord(record) {
      const label = String(record?.label || "");
      return /\bEXIF\b/i.test(label) && !isDecodedUserCommentRecord(record);
    }

    function looksLikeComfyGraphObject(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      return Object.values(value).some((node) => node && typeof node === "object" && node.class_type && node.inputs);
    }

    function extractComfyPromptData(graph) {
      const fallbackSettings = {};
      const saveNodes=Object.entries(graph||{}).filter(([,n])=>/^save.*(?:image|webp|png|jpeg|avif)/i.test(n?.class_type||'') && parseComfyReference(n.inputs?.images??n.inputs?.image));
      const savedImageGraph=saveNodes.length?collectComfyActiveGraph(graph,saveNodes.map(([id])=>[id,0])):graph;
      const samplerEntries = Object.entries(savedImageGraph || {}).filter(([, node]) => ["KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced"].includes(String(node?.class_type || "")));
      const activeGraph = samplerEntries.length ? collectComfyActiveGraph(graph, samplerEntries.map(([id]) => [id, 0])) : graph;
      for (const node of Object.values(activeGraph || {})) {
        if (!node || typeof node !== "object") continue;
        const inputs = node.inputs || {};
        if (isScalarValue(inputs.steps) && fallbackSettings.Steps == null) fallbackSettings.Steps = inputs.steps;
        if (isScalarValue(inputs.cfg) && fallbackSettings["CFG scale"] == null) fallbackSettings["CFG scale"] = inputs.cfg;
        if (isScalarValue(inputs.seed) && fallbackSettings.Seed == null) fallbackSettings.Seed = inputs.seed;
        if (isScalarValue(inputs.noise_seed) && fallbackSettings.Seed == null) fallbackSettings.Seed = inputs.noise_seed;
        if (isScalarValue(inputs.sampler_name) && fallbackSettings.Sampler == null) fallbackSettings.Sampler = inputs.sampler_name;
        if (isScalarValue(inputs.scheduler) && fallbackSettings.Scheduler == null) fallbackSettings.Scheduler = inputs.scheduler;
        if (isScalarValue(inputs.denoise) && fallbackSettings.Denoise == null) fallbackSettings.Denoise = inputs.denoise;
        if (isScalarValue(inputs.width) && isScalarValue(inputs.height) && fallbackSettings.Size == null) {
          fallbackSettings.Size = `${inputs.width}x${inputs.height}`;
        }
        if (isScalarValue(inputs.model_name) && fallbackSettings.Model == null) fallbackSettings.Model = inputs.model_name;
        if (isScalarValue(inputs.unet_name) && fallbackSettings.Model == null) fallbackSettings.Model = inputs.unet_name;
      }

      const positives = [];
      const negatives = [];
      let positiveResolved = false;
      let negativeResolved = false;

      const promptProvenance = [];
      const warnings = [];
      for (const [, sampler] of samplerEntries) {
        const inputs = comfySamplerInputs(graph, sampler);
        const positive = resolveComfyPromptReference(graph, inputs.positive, "positive");
        const negative = resolveComfyPromptReference(graph, inputs.negative, "negative");

        for (const resolved of [positive, negative]) {
          if (resolved.provenance) promptProvenance.push(resolved.provenance);
          if (resolved.warnings) warnings.push(...resolved.warnings);
        }
        if (positive.resolved) {
          positiveResolved = true;
          addUniqueComfyText(positives, positive.text);
        }
        if (negative.resolved) {
          negativeResolved = true;
          addUniqueComfyText(negatives, negative.text);
        }
      }

      if (!samplerEntries.length) {
        for (const node of Object.values(graph || {})) {
          if (!node || typeof node !== "object") continue;
          const inputs = node.inputs || {};
          const classType = String(node.class_type || "");
          const title = String(node._meta?.title || "");
          const label = `${classType} ${title}`.toLowerCase();

          if (!positiveResolved) {
            const direct = Object.prototype.hasOwnProperty.call(inputs, "prompt")
              ? inputs.prompt
              : inputs.text;
            if (typeof direct === "string" && direct.trim() && !/negative/.test(label)) {
              addUniqueComfyText(positives, normalizePromptText(direct.trim()));
            }
          }

          if (!negativeResolved) {
            const directNegative = inputs.negative_prompt;
            if (typeof directNegative === "string") {
              negativeResolved = true;
              addUniqueComfyText(negatives, normalizePromptText(directNegative.trim()));
            } else if (/negative/.test(label) && typeof inputs.text === "string") {
              negativeResolved = true;
              addUniqueComfyText(negatives, normalizePromptText(inputs.text.trim()));
            }
          }
        }
      }

      const [samplerId, sampler] = samplerEntries[0] || [];
      const samplerInputs = sampler ? comfySamplerInputs(graph, sampler) : {};
      const encoder = sampler ? findComfyUpstreamNode(
        graph,
        samplerInputs.positive,
        (node) => ["TextEncodeQwenImage21", "CLIPTextEncode", "MiniMaxH3ReferenceToVideo"].includes(String(node.class_type || ""))
      ) : null;
      const model = sampler ? comfyModelNameFromSampler(graph, sampler) : (fallbackSettings.Model || "");
      const textEncoder = comfyTextEncoderName(graph, encoder);
      const vae = sampler ? comfyVaeName(graph, samplerId, encoder) : "";
      const modelFamily = detectComfyModelFamily(activeGraph, model);
      const models=[...new Set(samplerEntries.map(([,s])=>comfyModelNameFromSampler(graph,s)).filter(Boolean))];
      const activeLoras=[...new Set(samplerEntries.flatMap(([,s])=>collectActiveComfyLoras(graph,comfySamplerInputs(graph,s).model)))];
      const regions=samplerEntries.flatMap(([,s])=>regionalResources(graph,comfySamplerInputs(graph,s).model));
      const size = sampler ? comfyLatentSize(graph, sampler) : (fallbackSettings.Size || "");

      const settings = {};
      if (modelFamily) settings["Model Family"] = modelFamily;
      if (model) settings.Model = model;
      if (textEncoder) settings["Text Encoder"] = textEncoder;
      if (vae) settings.VAE = vae;
      if (activeLoras.length) settings["Active LoRA"] = activeLoras.join("; ");
      if (isScalarValue(samplerInputs.steps)) settings.Steps = samplerInputs.steps;
      else if (fallbackSettings.Steps != null) settings.Steps = fallbackSettings.Steps;
      if (isScalarValue(samplerInputs.cfg)) settings["CFG scale"] = samplerInputs.cfg;
      else if (fallbackSettings["CFG scale"] != null) settings["CFG scale"] = fallbackSettings["CFG scale"];
      // Keep the existing main Seed field for copying. Label additional stages explicitly.
      const seeds = [];
      for (const [id, node] of samplerEntries) {
        const inputs = node.inputs || {};
        const noise = parseComfyReference(inputs.noise);
        const seed = inputs.seed ?? inputs.noise_seed ?? (noise && graph[noise.nodeId]?.inputs?.noise_seed);
        const value = resolveComfyScalarValue(graph, seed);
        if (/^[+-]?\d+$/.test(String(value))) seeds.push([id, value]);
      }
      if (seeds.length) {
        settings.Seed = seeds[0][1];
        for (const [id, value] of seeds.slice(1)) settings['Seed (node ' + id + ')'] = value;
      } else if (fallbackSettings.Seed != null) settings.Seed = fallbackSettings.Seed;
      if (isScalarValue(samplerInputs.sampler_name)) settings.Sampler = samplerInputs.sampler_name;
      else if (fallbackSettings.Sampler != null) settings.Sampler = fallbackSettings.Sampler;
      if (isScalarValue(samplerInputs.scheduler)) settings.Scheduler = samplerInputs.scheduler;
      else if (fallbackSettings.Scheduler != null) settings.Scheduler = fallbackSettings.Scheduler;
      if (isScalarValue(samplerInputs.denoise)) settings.Denoise = samplerInputs.denoise;
      else if (fallbackSettings.Denoise != null) settings.Denoise = fallbackSettings.Denoise;
      if (size) settings.Size = size;

      const bboxRoots = samplerEntries.filter(([id]) => Object.prototype.hasOwnProperty.call(savedImageGraph, id))
        .map(([, node]) => comfySamplerInputs(graph, node).positive);
      const bbox = BBoxMetadata.extract(graph, bboxRoots, { activeInputs: activeComfyInputs, scalar: resolveComfyScalarValue });
      if (!settings.Size && bbox.length === 1 && bbox[0].width && bbox[0].height) settings.Size = `${bbox[0].width}x${bbox[0].height}`;

      return {
        resourceFields: {model:sampler?model:"",models,activeLoras,regions,textEncoder,vae},
        positive: positives.join("\n\n").trim(),
        negative: negatives.join("\n\n").trim(),
        settings: Object.entries(settings).map(([key, value]) => `${key}: ${value}`).join(", "),
        positiveResolved,
        negativeResolved,
        provenance: promptProvenance,
        warnings,
        bbox,
      };
    }

    function comfySamplerInputs(graph, sampler) {
      const inputs = { ...(sampler?.inputs || {}) };
      if (!inputs.guider) return inputs;
      const hit = findComfyUpstreamNode(graph, inputs.guider, node => ["BasicGuider", "CFGGuider", "DualCFGGuider"].includes(String(node.class_type || "")));
      if (!hit) return inputs;
      const guider = hit.node.inputs || {};
      return { ...inputs, positive: guider.positive ?? guider.conditioning, negative: guider.negative, model: guider.model, cfg: guider.cfg };
    }

    function addUniqueComfyText(target, value) {
      const text = String(value || "").trim();
      if (text && !target.includes(text)) target.push(text);
    }

    function parseComfyReference(value) {
      if (!Array.isArray(value) || value.length < 2) return null;
      const nodeId = String(value[0]);
      const outputSlot = Number(value[1]);
      if (!nodeId || !Number.isFinite(outputSlot)) return null;
      return { nodeId, outputSlot };
    }

    function comfySwitchEnabled(value) {
      if (typeof value === "boolean") return value;
      if (typeof value === "number") return value !== 0;
      if (typeof value === "string") return /^(true|on|1|yes)$/i.test(value.trim());
      return Boolean(value);
    }

    function resolveComfyInputText(graph, value, polarity, seen) {
      if (typeof value === "string") {
        return { resolved: true, text: normalizePromptText(value.trim()) };
      }
      if (!parseComfyReference(value)) return { resolved: false, text: "" };
      return resolveComfyPromptReference(graph, value, polarity, seen);
    }

    function resolveComfyPromptReference(graph, value, polarity, seen = new Set()) {
      const ref = parseComfyReference(value);
      if (!ref) return { resolved: false, text: "" };

      const marker = `${ref.nodeId}:${ref.outputSlot}:${polarity}`;
      if (seen.has(marker) || seen.size >= 256) return { resolved: false, text: "" };
      seen.add(marker);
      const nextSeen = seen;

      return resolveComfyPromptNode(graph, graph?.[ref.nodeId], ref.outputSlot, polarity, nextSeen);
    }

    function resolveComfyDesignerOutput(graph, node, outputSlot, seen = new Set()) {
      const inputs = { ...(node.inputs || {}) };
      const scalarMemo = seen.scalarMemo || (seen.scalarMemo = new Map());
      for (const name of ["state_json", "use_layout_image", "style"]) {
        if (!parseComfyReference(inputs[name])) continue;
        const path = new Set(seen);
        path.scalarMemo = scalarMemo;
        const value = resolveComfyScalarValue(graph, inputs[name], path);
        if (value != null) inputs[name] = value;
        // Unresolved links remain links so the typed compiler rejects them.
      }
      return DesignerAdapters.resolve({ ...node, inputs }, outputSlot);
    }

    function resolveComfyPromptNode(graph, node, outputSlot, polarity, seen) {
      if (!node || typeof node !== "object") return { resolved: false, text: "" };
      const inputs = node.inputs || {};
      const classType = String(node.class_type || "");

      if (BBoxMetadata.isAssembler(node)) return { resolved: false, text: "" };

      if (typeof DesignerAdapters !== "undefined" && DesignerAdapters.supports(node)) {
        const designer = resolveComfyDesignerOutput(graph, node, outputSlot, seen);
        if (designer?.resolved && typeof designer.value !== "string") return { resolved: false, text: "", warnings: ["Selected Designer output is not a text output."] };
        if (designer) return designer;
      }

      if (/ConditioningZeroOut/i.test(classType)) {
        return { resolved: true, text: "" };
      }

      if (classType === "ComfySwitchNode") {
        return resolveComfyInputText(graph, activeComfyInputs(graph, node)[0], polarity, seen);
      }

      const hasPrompt = Object.prototype.hasOwnProperty.call(inputs, "prompt");
      const hasNegativePrompt = Object.prototype.hasOwnProperty.call(inputs, "negative_prompt");
      if (hasPrompt && hasNegativePrompt) {
        const inputName = outputSlot === 1 ? "negative_prompt" : "prompt";
        return resolveComfyInputText(graph, inputs[inputName], polarity, seen);
      }

      if (polarity === "negative" && hasNegativePrompt) return resolveComfyInputText(graph, inputs.negative_prompt, polarity, seen);
      if (polarity === "positive" && hasPrompt) return resolveComfyInputText(graph, inputs.prompt, polarity, seen);
      if (Object.prototype.hasOwnProperty.call(inputs, "text")) return resolveComfyInputText(graph, inputs.text, polarity, seen);

      const candidates = polarity === "negative"
        ? ["negative", "prompt", "value", "string"]
        : ["positive", "value", "string"];
      for (const inputName of candidates) {
        if (!Object.prototype.hasOwnProperty.call(inputs, inputName)) continue;
        const resolved = resolveComfyInputText(graph, inputs[inputName], polarity, seen);
        if (resolved.resolved) return resolved;
      }

      for (const [inputName, value] of Object.entries(inputs)) {
        if (!/(conditioning|positive|negative|prompt|text|string|value|on_true|on_false)/i.test(inputName)) continue;
        const resolved = resolveComfyInputText(graph, value, polarity, seen);
        if (resolved.resolved) return resolved;
      }

      return { resolved: false, text: "" };
    }

    // All upstream consumers must agree on the one active switch edge.
    function activeComfyInputs(graph, node) {
      const inputs = node?.inputs || {};
      if (String(node?.class_type || "") === "ComfySwitchNode") {
        const selected = resolveComfyScalarValue(graph, inputs.switch);
        if (selected == null) return [];
        return [comfySwitchEnabled(selected) ? inputs.on_true : inputs.on_false];
      }
      const preferred = ["model", "unet", "clip", "vae", "conditioning", "positive", "negative", "samples", "latent_image", "image", "images"];
      const keys = [...new Set([...preferred, ...Object.keys(inputs)])];
      return keys.filter(key => Object.prototype.hasOwnProperty.call(inputs, key)).map(key => inputs[key]);
    }

    function collectComfyActiveGraph(graph, roots) {
      const active = {};
      const seen = new Set();
      const stack = [...roots];
      while (stack.length && seen.size < 10000) {
        const ref = parseComfyReference(stack.pop());
        if (!ref) continue;
        const marker = `${ref.nodeId}:${ref.outputSlot}`;
        if (seen.has(marker)) continue;
        seen.add(marker);
        const node = graph?.[ref.nodeId];
        if (!node || typeof node !== "object") continue;
        active[ref.nodeId] = node;
        for (const value of activeComfyInputs(graph, node)) if (parseComfyReference(value)) stack.push(value);
      }
      return active;
    }

    function findComfyUpstreamNode(graph, value, predicate, seen = new Set()) {
      // Iterative DFS: one predicate visit per node/output, including shared DAG paths.
      const stack = [value];
      while (stack.length && seen.size < 10000) {
        const ref = parseComfyReference(stack.pop());
        if (!ref) continue;
        const marker = `${ref.nodeId}:${ref.outputSlot}`;
        if (seen.has(marker)) continue;
        seen.add(marker);
        const node = graph?.[ref.nodeId];
        if (!node || typeof node !== "object") continue;
        if (predicate(node, ref)) return { id: ref.nodeId, node, outputSlot: ref.outputSlot };
        const values = activeComfyInputs(graph, node);
        for (let i = values.length - 1; i >= 0; i--) if (parseComfyReference(values[i])) stack.push(values[i]);
      }
      return null;
    }

    function resolveComfyScalarValue(graph, value, seen = new Set()) {
      if (isScalarValue(value)) return value;
      const ref = parseComfyReference(value);
      if (!ref) return null;
      const marker = `${ref.nodeId}:${ref.outputSlot}`;
      const memo = seen.scalarMemo || (seen.scalarMemo = new Map());
      if (memo.has(marker)) return memo.get(marker);
      if (seen.has(marker) || seen.size >= 256 || memo.size >= 10000) return null;
      seen.add(marker);
      const nextSeen = seen;

      const result = (() => {
        const node = graph?.[ref.nodeId];
        if (!node || typeof node !== "object") return null;
        const inputs = node.inputs || {};
        const classType = String(node.class_type || "");

        if (classType === "ComfySwitchNode") {
          const selected = resolveComfyScalarValue(graph, inputs.switch, nextSeen);
          return selected == null ? null : resolveComfyScalarValue(graph, comfySwitchEnabled(selected) ? inputs.on_true : inputs.on_false, nextSeen);
        }

        if (typeof DesignerAdapters !== "undefined" && DesignerAdapters.supports(node)) {
          const designer = resolveComfyDesignerOutput(graph, node, ref.outputSlot, nextSeen);
          if (designer?.resolved && isScalarValue(designer.value)) return designer.value;
          if (designer) return null;
        }

        if (classType === "ResolutionSelector") {
          const aspect = String(inputs.aspect_ratio || "");
          const match = aspect.match(/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/);
          const megapixels = Number(inputs.megapixels);
          const multiple = Math.max(1, Number(inputs.multiple) || 1);
          if (match && Number.isFinite(megapixels) && megapixels > 0) {
            const ratio = Number(match[1]) / Number(match[2]);
            const pixels = megapixels * 1024 * 1024;
            const rawWidth = Math.sqrt(pixels * ratio);
            const rawHeight = Math.sqrt(pixels / ratio);
            const width = Math.max(multiple, Math.round(rawWidth / multiple) * multiple);
            const height = Math.max(multiple, Math.round(rawHeight / multiple) * multiple);
            return ref.outputSlot === 1 ? height : width;
          }
        }

        for (const inputName of ["value", "width", "height", "int", "number"]) {
          if (!Object.prototype.hasOwnProperty.call(inputs, inputName)) continue;
          const resolved = resolveComfyScalarValue(graph, inputs[inputName], nextSeen);
          if (resolved != null) return resolved;
        }
        return null;
      })();
      memo.set(marker, result);
      return result;
    }

    function comfyModelNameFromSampler(graph, sampler) {
      const hit = findComfyUpstreamNode(
        graph,
        comfySamplerInputs(graph, sampler).model,
        (node) => ["UNETLoader", "CheckpointLoaderSimple", "CheckpointLoader"].includes(String(node.class_type || ""))
      );
      if (!hit) return "";
      const inputs = hit.node.inputs || {};
      return String(inputs.unet_name || inputs.ckpt_name || inputs.model_name || "");
    }

    function comfyTextEncoderName(graph, encoder) {
      if (!encoder) return "";
      const hit = findComfyUpstreamNode(
        graph,
        encoder.node?.inputs?.clip,
        (node) => String(node.class_type || "") === "CLIPLoader"
      );
      return hit ? String(hit.node.inputs?.clip_name || "") : "";
    }

    function comfyVaeName(graph, samplerId, encoder) {
      if (encoder && parseComfyReference(encoder.node?.inputs?.vae)) {
        const hit = findComfyUpstreamNode(
          graph,
          encoder.node.inputs.vae,
          (node) => String(node.class_type || "") === "VAELoader"
        );
        if (hit) return String(hit.node.inputs?.vae_name || "");
      }

      for (const node of Object.values(graph || {})) {
        if (String(node?.class_type || "") !== "VAEDecode") continue;
        const samples = parseComfyReference(node.inputs?.samples);
        if (!samples || samples.nodeId !== String(samplerId)) continue;
        const hit = findComfyUpstreamNode(
          graph,
          node.inputs?.vae,
          (candidate) => String(candidate.class_type || "") === "VAELoader"
        );
        if (hit) return String(hit.node.inputs?.vae_name || "");
      }

      return "";
    }

    function detectComfyModelFamily(graph, modelName) {
      const hasMossClip = Object.values(graph || {}).some(
        (node) => String(node?.class_type || "") === "CLIPLoader" &&
          String(node.inputs?.type || "").toLowerCase() === "moss_image"
      );
      if (hasMossClip || /(?:^|[\\/])moss[-_]image(?:[\\/_.-]|$)/i.test(String(modelName || ""))) {
        return "MOSS-Image";
      }

      const hasKrea2Clip = Object.values(graph || {}).some(
        (node) => String(node?.class_type || "") === "CLIPLoader" &&
          String(node.inputs?.type || "").toLowerCase() === "krea2"
      );
      if (hasKrea2Clip || /(?:^|[\\/])(krea2|kres2)|\bkrea2\b|\bkres2\b/i.test(String(modelName || ""))) {
        return "Krea2";
      }

      const hasQwen21Encoder = Object.values(graph || {}).some(
        (node) => String(node?.class_type || "") === "TextEncodeQwenImage21"
      );
      if (hasQwen21Encoder || /qwen_image_2[._-]?1/i.test(String(modelName || ""))) {
        return "Qwen Image 2.1";
      }
      return "";
    }

    function regionalResources(graph,model){
      const resources=[],seen=new Set();
      let edge=model;
      while(parseComfyReference(edge)&&!seen.has(edge[0])){
        seen.add(edge[0]);const n=graph[edge[0]],inputs=n?.inputs||{};
        if(n?.class_type==='MOSSBBoxRegionalLoRA'){
          const frame=parseComfyReference(inputs.framing_data),canvas=graph[frame?.nodeId];
          let boxes=[];try{boxes=JSON.parse(canvas?.inputs?.layout_data).boxes||[];}catch{}
          for(const box of boxes){
            const region=(box.slot||'').toUpperCase()+' · '+box.id;
            const external=inputs['box_lora_'+box.id];
            if(external){
              const stop=new Set();
              if(parseComfyReference(inputs.model))stop.add(inputs.model.join(':'));
              for(const value of collectActiveComfyLoras(graph,external,stop)){
                const [name,strength]=value.split(/\s+@/);resources.push({name,strength,region});
              }
            }else if(box.regionalLoRA?.name && Number(box.regionalLoRA.strength??1)!==0){
              resources.push({name:box.regionalLoRA.name,strength:String(box.regionalLoRA.strength??1),region});
            }
          }
        }
        edge=n?.class_type==='ComfySwitchNode'?activeComfyInputs(graph,n)[0]:inputs.model;
      }
      return resources;
    }

    function collectActiveComfyLoras(graph, value, seen = new Set(), output = []) {
      let current = value;
      while (seen.size < 10000) {
        const ref = parseComfyReference(current);
        if (!ref) break;
        const marker = `${ref.nodeId}:${ref.outputSlot}`;
        if (seen.has(marker)) break;
        seen.add(marker);
        const node = graph?.[ref.nodeId];
        if (!node || typeof node !== "object") break;
        const inputs = node.inputs || {};
        const classType = String(node.class_type || "");
        if (classType === "ComfySwitchNode") {
          current = activeComfyInputs(graph, node)[0];
          continue;
        }
        if (/Power Lora Loader/i.test(classType)) {
          for (const [inputName, item] of Object.entries(inputs)) {
            if (/^lora_/i.test(inputName) && item && typeof item === "object" && item.on === true && Number(item.strength)!==0 && item.lora) output.push(`${item.lora} @${item.strength}`);
          }
        }
        if (/LoraLoader/i.test(classType) && typeof inputs.lora_name === "string" && Number(inputs.strength_model) !== 0) output.push(`${inputs.lora_name} @${inputs.strength_model}`);
        current = inputs.model;
      }
      return [...new Set(output)];
    }

    function comfyLatentSize(graph, sampler) {
      const latent = sampler?.inputs?.latent_image;
      const hit = findComfyUpstreamNode(
        graph,
        latent,
        (node) => ["EmptyLatentImage", "EmptySD3LatentImage", "EmptyFlux2LatentImage", "MiniMaxH3ReferenceToVideo"].includes(String(node.class_type || ""))
      );
      if (!hit) return "";
      const width = resolveComfyScalarValue(graph, hit.node.inputs?.width);
      const height = resolveComfyScalarValue(graph, hit.node.inputs?.height);
      if (width == null || height == null || !Number.isFinite(Number(width)) || !Number.isFinite(Number(height)) || Number(width) <= 0 || Number(height) <= 0) return "";
      return `${width}x${height}`;
    }

    function isScalarValue(value) {
      return value != null && !Array.isArray(value) && typeof value !== "object";
    }

    function normalizePromptText(text) {
      const parsed = tryJson(text);
      if (!parsed || typeof parsed !== "object") return text;
      if (parsed.high_level_description || parsed.style_description || parsed.compositional_deconstruction) {
        return JSON.stringify(parsed, null, 2);
      }
      return flattenPromptObject(parsed).join("\n").trim() || JSON.stringify(parsed, null, 2);
    }

    function flattenPromptObject(value, prefix = "") {
      const lines = [];
      if (typeof value === "string") {
        if (value.trim()) lines.push(prefix ? `${prefix}: ${value.trim()}` : value.trim());
        return lines;
      }
      if (Array.isArray(value)) {
        for (const item of value) lines.push(...flattenPromptObject(item, prefix));
        return lines;
      }
      if (!value || typeof value !== "object") return lines;
      for (const [key, item] of Object.entries(value)) {
        if (key === "bbox" || key === "color_palette") continue;
        if (typeof item === "string") {
          if (item.trim()) lines.push(`${humanizePromptKey(key)}: ${item.trim()}`);
        } else {
          lines.push(...flattenPromptObject(item, humanizePromptKey(key)));
        }
      }
      return lines;
    }

    function humanizePromptKey(key) {
      return String(key).replace(/_/g, " ");
    }

    function looksLikeBinaryJunk(text) {
      const clean = String(text || "").trim();
      if (!clean) return true;
      const lines = clean.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      if (!lines.length) return true;
      const useful = lines.filter((line) => isUsefulPromptLine(line));
      return useful.length === 0;
    }

    function hasComfyReferenceValue(text) {
      return /\[['"][^'"]+['"],\s*0\]/.test(String(text || ""));
    }

    function isComfyWorkflow(parsed) {
      if (parsed.workflow || (parsed.prompt && looksLikeComfyGraph(parsed.prompt))) return true;
      return parsed.records.map((record) => cleanRawValue(record)).some((value) => looksLikeComfyGraph(value));
    }

    function isA1111Metadata(parsed) {
      if (parsed.a1111) return true;
      return parsed.records
        .map((record) => cleanRawValue(record))
        .some((value) => /(?:^|[\n\r\x00])(?:Negative prompt:|Steps:|Sampler:|CFG scale:|Seed:|Model hash:)/i.test(value));
    }


    function looksLikeComfyGraph(text) {
      return /"class_type"\s*:|"inputs"\s*:|"outputs"\s*:|"widgets_values"\s*:|"links"\s*:/i.test(text);
    }

    function cleanRawValue(record) {
      const value = typeof record.value === "string" ? record.value : pretty(record.value);
      const clean = trimBinaryText(value);
      if (isDecodedUserCommentRecord(record)) return clean;
      if (/EXIF/i.test(record.label)) {
        const starts = [
          clean.search(/\bmasterpiece\b/i),
          clean.search(/\bNegative prompt:\s*/i),
          clean.search(/\bSteps:\s*/i),
          clean.search(/\bprompt:\s*[{[]/i),
          clean.search(/"prompt"\s*:/i),
          clean.search(/"workflow"\s*:/i),
        ].filter((index) => index >= 0);
        return starts.length ? clean.slice(Math.min(...starts)).trim() : clean;
      }
      return clean;
    }

    function extractJsonAround(text, key, budget = { remaining: 8 * 1024 * 1024 }) {
      const out = [];
      const quoted = `"${key}"`;
      let index = text.indexOf(quoted);
      let attempts = 0;
      const checkedStarts = new Set();
      while (index !== -1 && out.length < 8 && attempts++ < 32 && budget.remaining > 0) {
        const start = text.lastIndexOf("{", index);
        if (checkedStarts.has(start)) { index = text.indexOf(quoted, index + quoted.length); continue; }
        checkedStarts.add(start);
        const end = findJsonEnd(text, start, budget);
        if (start !== -1 && end !== -1) {
          const json = text.slice(start, end + 1);
          out.push({ label: `Scan ${key}`, value: json });
        }
        index = text.indexOf(quoted, index + quoted.length);
      }
      return out.slice(0, 8);
    }

    function extractPrefixedJson(text, key, budget = { remaining: 8 * 1024 * 1024 }) {
      const out = [];
      const pattern = new RegExp(`(?:^|[\\x00\\n\\r])${key}\\s*:`, "gi");
      let match = pattern.exec(text);
      let attempts = 0;
      while (match && out.length < 8 && attempts++ < 32 && budget.remaining > 0) {
        const brace = text.indexOf("{", pattern.lastIndex);
        if (brace !== -1) {
          const end = findJsonEnd(text, brace, budget);
          if (end !== -1) out.push({ label: `Scan ${key}`, value: text.slice(brace, end + 1) });
        }
        match = pattern.exec(text);
      }
      return out.slice(0, 8);
    }

    function extractA1111(text) {
      const match = text.match(/(?:^|[\n\r\x00])(?:Negative prompt:|Steps:|Sampler:|CFG scale:|Seed:)[\s\S]{0,5000}/i);
      if (!match) return [];
      const markerIndex = match.index + (match[0][0] === "\n" || match[0][0] === "\r" || match[0][0] === "\0" ? 1 : 0);
      const start = findA1111Start(text, markerIndex);
      const end = findA1111End(text, markerIndex + match[0].length);
      return [{ label: "Scan A1111", value: trimBinaryText(text.slice(start, end)) }];
    }

    function splitA1111(text, { preservePositiveStart = false } = {}) {
      const clean = preservePositiveStart ? text : trimBinaryText(text);
      const preparePositive = (value) =>
        preservePositiveStart ? value.trim() : cleanPositive(value);
      const negative = /\bNegative prompt:[ \t]*/i.exec(clean);
      const start = negative ? negative.index + negative[0].length : 0;
      const tail = clean.slice(start);
      // Prefer a settings line. Do not consume "Variation seed" or ordinary prompt text.
      const marker = /^[ \t]*(?:Steps:\s*\d+|Seed:\s*[+-]?\d+[ \t]*(?:,|$)|Sampler:|CFG scale:)/im.exec(tail);
      const inline = marker ? -1 : tail.search(/\bSteps:\s*\d+/i);
      const end = marker ? start + marker.index : inline >= 0 ? start + inline : clean.length;
      return {
        positive: preparePositive(clean.slice(0, negative ? negative.index : end)),
        negative: negative ? clean.slice(start, end).trim() : "",
        settings: end < clean.length ? cleanSettings(clean.slice(end)) : "",
      };
    }

    function findA1111Start(text, markerIndex) {
      const windowStart = Math.max(0, markerIndex - 4000);
      const before = text.slice(windowStart, markerIndex);
      const separators = ["parameters", "UserComment", "Description"];
      let separatorIndex = -1;
      let separatorLength = 0;
      for (const separator of separators) {
        const index = before.lastIndexOf(separator);
        if (index > separatorIndex) {
          separatorIndex = index;
          separatorLength = separator.length;
        }
      }
      if (separatorIndex !== -1) {
        let start = separatorIndex + separatorLength;
        while (start < before.length && /[\s\x00:=]/.test(before[start])) start++;
        return windowStart + start;
      }
      const promptStart = findPromptStart(before);
      if (promptStart !== -1) return windowStart + promptStart;
      const doubleBreak = Math.max(before.lastIndexOf("\n\n"), before.lastIndexOf("\r\n\r\n"));
      if (doubleBreak !== -1) return windowStart + doubleBreak + 2;
      return windowStart;
    }

    function findA1111End(text, fallbackEnd) {
      const tail = text.slice(fallbackEnd, fallbackEnd + 4000);
      const markers = [
        tail.search(/\n\s*[{[]\s*"/),
        tail.search(/"\s*:\s*[{[]/),
        tail.search(/\n\s*"workflow"\s*:/i),
        tail.search(/\n\s*"prompt"\s*:/i),
      ].filter((index) => index > 0);
      return markers.length ? fallbackEnd + Math.min(...markers) : fallbackEnd;
    }

    function findPromptStart(text) {
      const patterns = [
        /\bmasterpiece\b/i,
        /\bbest quality\b/i,
        /\bscore_[0-9]\b/i,
        /\b1girl\b/i,
        /\b1boy\b/i,
        /\bsolo\b/i,
        /<lora:/i,
        /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/,
      ];
      let best = -1;
      for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match && (best === -1 || match.index < best)) best = match.index;
      }
      return best;
    }

    function cleanSettings(text) {
      const clean = cleanMetadataText(text);
      const lines = clean.split(/[\r\n]+/);
      const parts = [lines[0]];
      for (const next of lines.slice(1)) {
        if (!/^\s*(?:Seed|Steps|Sampler|Scheduler|CFG scale|Size|Model|Model hash|Lora hashes|VAE|Clip skip|Denoising strength|Variation seed):/i.test(next)) break;
        parts.push(next.trim());
      }
      const line = parts.map((part, i) => i === parts.length - 1 ? part : part.replace(/,\s*$/, "")).join(", ");
      const stop = line.search(/\s(?:[{[]\s*"|prompt:\s*[{[]|"(?:prompt|workflow)"\s*:)/i);
      return (stop > 0 ? line.slice(0, stop) : line).trim();
    }

    function cleanPositive(text) {
      const clean = trimBinaryText(text);
      const starts = [
        clean.search(/\bmasterpiece\b/i),
        clean.search(/\bbest quality\b/i),
        clean.search(/\bscore_[0-9]\b/i),
        clean.search(/\b1girl\b/i),
        clean.search(/\b1boy\b/i),
        clean.search(/\bsolo\b/i),
        clean.search(/<lora:/i),
        clean.search(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/),
      ].filter((index) => index >= 0);
      if (starts.length) return clean.slice(Math.min(...starts)).trim();

      const lines = clean.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const useful = lines.filter((line) => isUsefulPromptLine(line));
      return (useful.join(" ") || clean).trim();
    }

    function isUsefulPromptLine(line) {
      const text = line.replace(/\uFFFD/g, "").trim();
      if (text.length < 2) return false;
      if (/^(MM|II|\*|>|\/|\\|\|)+$/i.test(text)) return false;
      if (/^[\x00-\x1f\x7f-\x9f\s]+$/.test(text)) return false;
      if (/[<>(),_:a-zA-Z0-9]/.test(text) && text.length > 4) return true;
      return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(text);
    }

    function findJsonEnd(text, start, budget = null) {
      if (start < 0) return -1;
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = start; i < text.length; i++) {
        if (budget && budget.remaining-- <= 0) return -1;
        const ch = text[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === "\"") inString = false;
          continue;
        }
        if (ch === "\"") inString = true;
        if (ch === "{") depth++;
        if (ch === "}") depth--;
        if (depth === 0) return i;
      }
      return -1;
    }

    function detectType(bytes, name = "") {
      const lower = name.toLowerCase();
      if (/\.tiff?$/.test(lower)) return "tiff";
      if (lower.endsWith(".bmp")) return "bmp";
      if (lower.endsWith(".avif")) return "avif";
      if (lower.endsWith(".heif") || lower.endsWith(".heic")) return "heif";
      if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "png";
      if (startsWith(bytes, [0xff, 0xd8])) return "jpeg";
      if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
      if (ascii(bytes, 4, 4) === "ftyp") return ascii(bytes, 8, 4) === "avif" ? "avif" : "isobmff";
      return "unknown";
    }

    function looksUseful(text) {
      return /workflow|prompt|ComfyUI|Negative prompt|Steps:|Seed:|xmpmeta|Exif/i.test(text);
    }

    function cleanMetadataText(text) {
      return metadataText(text)
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]+/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    function trimBinaryText(text) {
      return cleanMetadataText(text).slice(0, 200000);
    }

    function deNullText(text) {
      return text.replace(/\0/g, "");
    }

    function tryJson(text) {
      if (typeof text !== "string" || text.length > 8 * 1024 * 1024) return null;
      let depth = 0, quoted = false, escaped = false;
      for (const char of text) {
        if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
        if (char === '"') quoted = true;
        else if (char === "{" || char === "[") { if (++depth > 128) return null; }
        else if (char === "}" || char === "]") depth--;
      }
      try {
        // ComfyUI can store 64-bit seeds as JSON numbers, including in widget arrays.
        if (/\d{16,}/.test(text)) {
          return JSON.parse(text, function (key, value, context) {
            if ((key === "seed" || key === "noise_seed" || key === "value" || Array.isArray(this)) &&
                typeof value === "number" && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source)) {
              return context.source;
            }
            return value;
          });
        }
        return JSON.parse(text);
      } catch { return null; }
    }

    function pretty(value) {
      if (typeof value === "string") {
        const parsed = tryJson(value);
        return parsed ? JSON.stringify(parsed, null, 2) : value;
      }
      return JSON.stringify(value, null, 2);
    }

    function readU16(bytes, offset) {
      return (bytes[offset] << 8) | bytes[offset + 1];
    }

    function readU32(bytes, offset) {
      return ((bytes[offset] * 0x1000000) + ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3])) >>> 0;
    }

    function readU32LE(bytes, offset) {
      return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
    }

    function readU64(bytes, offset) {
      return (BigInt(readU32(bytes, offset)) << 32n) | BigInt(readU32(bytes, offset + 4));
    }

    function ascii(bytes, offset, length) {
      return String.fromCharCode(...bytes.slice(offset, offset + length));
    }

    function startsWith(bytes, signature) {
      return signature.every((byte, index) => bytes[index] === byte);
    }

    function formatBytes(value) {
      if (value < 1024) return `${value} B`;
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
      return `${(value / 1024 / 1024).toFixed(2)} MB`;
    }

    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, (ch) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#039;",
      }[ch]));
    }
