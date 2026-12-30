use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value as V};
use std::{
    collections::{BTreeMap as B, HashMap as H, HashSet as S},
    hash::{Hash, Hasher},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
type R<T> = Result<T, Box<dyn std::error::Error>>;
type Intel = H<String, V>;
fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs_f64()
}
fn db(name: &str) -> R<Connection> {
    let c = Connection::open_with_flags(
        std::path::Path::new(".data").join(format!("{name}.sqlite3")),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    c.execute_batch(
        "PRAGMA query_only=ON;PRAGMA temp_store=MEMORY;PRAGMA cache_size=-32768;BEGIN",
    )?;
    Ok(c)
}
fn intel(dns: bool, asn: bool) -> R<Intel> {
    let c = db("enrichment")?;
    let mut st = c.prepare("select kind,key,value,expires from cache order by kind")?;
    let mut rows = st.query([])?;
    let mut out = Intel::new();
    let mut holders = H::new();
    let t = now();
    while let Some(r) = rows.next()? {
        let kind: String = r.get(0)?;
        let ip: String = r.get(1)?;
        let expires: f64 = r.get(3)?;
        let Ok(v) = serde_json::from_str::<V>(r.get_ref(2)?.as_str()?) else {
            continue;
        };
        if kind == "holder" {
            if expires > t {
                holders.insert(ip, v["holder"].clone());
            }
            continue;
        }
        if !(dns && kind == "dns" || asn && kind == "bgp") || !v["status"].is_string() {
            continue;
        }
        let o = out.entry(ip).or_insert(json!({}));
        for k in ["asns", "hostname", "prefix", "source"] {
            if v.get(k).is_some() {
                o[k] = v[k].clone()
            }
        }
        o[format!("{kind}Status")] = v["status"].clone();
        o[format!("{kind}Stale")] = json!(expires <= t);
    }
    for v in out.values_mut() {
        if let Some(a) = v["asns"].as_array_mut() {
            for item in a {
                if item["holder"].as_str().unwrap_or("").is_empty() {
                    if let Some(h) = holders.get(&item["asn"].to_string()) {
                        item["holder"] = h.clone()
                    }
                }
            }
        }
    }
    Ok(out)
}
fn info<'a>(i: &'a Intel, ip: &str) -> &'a V {
    i.get(ip).unwrap_or(&V::Null)
}
fn names(v: &V) -> B<u64, String> {
    v["asns"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| {
            Some((
                a["asn"].as_u64()?,
                a["holder"].as_str().unwrap_or("").to_owned(),
            ))
        })
        .collect()
}
fn label(a: &B<u64, String>) -> String {
    a.keys()
        .map(|n| format!("AS{n}"))
        .collect::<Vec<_>>()
        .join(" / ")
}
fn holder(a: &B<u64, String>) -> String {
    a.values()
        .filter(|s| !s.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join(" / ")
}
fn top(m: &H<String, u64>, n: usize) -> Vec<String> {
    let mut k = m.keys().cloned().collect::<Vec<_>>();
    k.sort_by_key(|x| (std::cmp::Reverse(m[x]), x.clone()));
    k.truncate(n);
    k
}
fn bins(a: &[[u64; 2]]) -> V {
    V::Array(a.iter().map(|b| json!({"up":b[0],"down":b[1]})).collect())
}
fn diagram(c: &Connection, i: &Intel, s: f64, e: f64, map: bool, dir: &str, peers: bool) -> R<V> {
    let mut q=c.prepare("select src,dst,direction,application,bytes,received from flows where received>=? and received<? and bytes>0 and direction in ('Ingress','Egress')")?;
    let mut rows = q.query([s, e])?;
    let mut used = 0u64;
    let mut volume = 0u64;
    let mut paths = H::<[String; 3], u64>::new();
    let mut cols: [H<String, u64>; 3] = Default::default();
    let mut network = H::new();
    let mut stars = H::<String, Vec<[u64; 2]>>::new();
    let mut groups = H::<String, H<String, u64>>::new();
    let mut org = H::<String, B<u64, String>>::new();
    let mut cache = H::<String, String>::new();
    while let Some(r) = rows.next()? {
        let d = r.get_ref(2)?.as_str()?;
        if !map && dir != "all" && d != dir {
            continue;
        }
        let down = d == "Ingress";
        let ip = r.get_ref(if down { 0 } else { 1 })?.as_str()?;
        let size = r.get::<_, i64>(4)? as u64;
        volume += size;
        used += 1;
        if map {
            let idx = (((r.get::<_, f64>(5)? - s) / ((e - s) / 60.0)) as usize).min(59);
            stars
                .entry(ip.to_owned())
                .or_insert_with(|| vec![[0, 0]; 60])[idx][down as usize] += size;
        } else {
            let key = cache.entry(ip.into()).or_insert_with(|| {
                let a = names(info(i, ip));
                let k = label(&a);
                if k.is_empty() {
                    return ip.to_string();
                }
                let h = holder(&a);
                if !h.is_empty() {
                    network.insert(k.clone(), h);
                }
                k
            });
            let path: [String; 3] = [r.get(if down { 1 } else { 0 })?, r.get(3)?, key.clone()];
            for k in 0..3 {
                *cols[k].entry(path[k].clone()).or_default() += size;
            }
            *paths.entry(path).or_default() += size;
        }
    }
    if !map {
        let tops: Vec<_> = cols.iter().map(|m| top(m, 5)).collect();
        let mut grouped = B::<[Option<String>; 3], u64>::new();
        for (p, v) in paths {
            *grouped
                .entry(std::array::from_fn(|k| {
                    tops[k].contains(&p[k]).then(|| p[k].clone())
                }))
                .or_default() += v;
        }
        let mut ps: Vec<_> = grouped.into_iter().collect();
        ps.sort_by_key(|p| std::cmp::Reverse(p.1));
        network.retain(|k, _| tops[2].contains(k));
        let devices: H<_, _> = tops[0]
            .iter()
            .filter_map(|ip| Some((ip, info(i, ip)["hostname"].as_str()?)))
            .collect();
        return Ok(
            json!({"start":s,"end":e,"deviceNames":devices,"networkNames":network,"paths":ps.into_iter().map(|([d,a,n],v)|json!({"device":d,"service":a,"network":n,"bytes":v})).collect::<Vec<_>>()}),
        );
    }
    for (ip, b) in &stars {
        let a = names(info(i, ip));
        let k = if a.is_empty() {
            "Unresolved".into()
        } else {
            label(&a)
        };
        let os = org.entry(k.clone()).or_default();
        for (n, h) in a {
            if os.entry(n).or_default().is_empty() {
                os.insert(n, h);
            }
        }
        let size = b.iter().flatten().sum::<u64>();
        *cols[2].entry(k.clone()).or_default() += size;
        groups.entry(k).or_default().insert(ip.clone(), size);
    }
    let mut output = vec![];
    for k in top(&cols[2], 6) {
        let g = &groups[&k];
        let mut totals = vec![[0u64; 2]; 60];
        for ip in g.keys() {
            for (t, b) in totals.iter_mut().zip(&stars[ip]) {
                t[0] += b[0];
                t[1] += b[1];
            }
        }
        let mut points = vec![];
        for ip in top(g, 6) {
            let mut hasher = std::collections::hash_map::DefaultHasher::new();
            ip.hash(&mut hasher);
            let mut star = json!({"id":format!("{:024x}",hasher.finish()),"bytes":g[&ip],"bins":bins(&stars[&ip])});
            if peers {
                star["ip"] = json!(ip);
                let v = info(i, &ip);
                if v["dnsStatus"] == "resolved"
                    && v["dnsStale"] == false
                    && v["hostname"].is_string()
                {
                    star["hostname"] = v["hostname"].clone()
                }
            }
            points.push(star);
        }
        output.push(json!({"key":k,"bytes":cols[2][&k],"holders":org[&k].iter().collect::<Vec<_>>(),"peerCount":g.len(),"bins":bins(&totals),"stars":points}));
    }
    Ok(json!({"start":s,"end":e,"count":groups.len(),"used":used,"volume":volume,"rows":output}))
}
fn overview(c: &Connection, i: &Intel, s: f64, e: f64) -> R<V> {
    let mut q=c.prepare("select src,dst,direction,application,protocol,bytes,packets,received,coalesce(flow_key,cast(id as text)) from flows where received>=? and received<?")?;
    let mut rows = q.query([s, e])?;
    let width = (e - s) / 48.;
    let mut series = [[0u64; 4]; 48];
    let mut total = 0u64;
    let mut packets = 0u64;
    let mut count = 0u64;
    let mut exports = S::<String>::new();
    let mut oldest: Option<f64> = None;
    let mut groups: [H<String, [u64; 3]>; 4] = Default::default();
    let mut devices = H::<String, [u64; 2]>::new();
    while let Some(r) = rows.next()? {
        let size = r.get::<_, i64>(5)? as u64;
        let pk = r.get::<_, i64>(6)? as u64;
        let t: f64 = r.get(7)?;
        let d = r.get_ref(2)?.as_str()?;
        total += size;
        packets += pk;
        count += 1;
        oldest = Some(t.min(oldest.unwrap_or(t)));
        exports.insert(r.get(8)?);
        let b = &mut series[(((t - s) / width) as usize).min(47)];
        let side = match d {
            "Ingress" => 0,
            "Egress" => 1,
            _ => 2,
        };
        b[side] += size;
        b[3] += 1;
        if side < 2 {
            devices.entry(r.get(1 - side)?).or_default()[side] += size;
        }
        for (g, j) in groups.iter_mut().zip([0, 1, 3, 4]) {
            let val = g.entry(r.get(j)?).or_default();
            val[0] += size;
            val[1] += pk;
            val[2] += 1;
        }
    }
    let mut enrich = Intel::new();
    let mut asns = B::<String, (String, u64, u64)>::new();
    // Match SQLite GROUP BY dst order for equal totals and conflicting cached names.
    let mut destinations = groups[1].iter().collect::<Vec<_>>();
    destinations.sort_unstable_by_key(|(addr, _)| *addr);
    let mut first = H::new();
    for (addr, a) in destinations {
        let ns = names(info(i, addr));
        let k = if ns.is_empty() {
            "Unknown / local".to_string()
        } else {
            label(&ns)
        };
        first.entry(k.clone()).or_insert(addr);
        let v = asns.entry(k).or_default();
        v.1 += a[0];
        v.2 += a[2];
        if v.0.is_empty() {
            v.0 = holder(&ns)
        }
    }
    let mut orgs = asns.into_iter().collect::<Vec<_>>();
    orgs.sort_by_key(|a| (std::cmp::Reverse(a.1 .1), first[&a.0]));
    let mut devs = devices
        .into_iter()
        .filter(|x| x.1[0] + x.1[1] > 0)
        .collect::<Vec<_>>();
    devs.sort_by_key(|(k, v)| (std::cmp::Reverse(v[0] + v[1]), k.clone()));
    devs.truncate(5);
    let mut out = json!({"mode":"live","start":s,"end":e,"now":e*1000.,"minutes":(e-s)/60.,
 "series":series.iter().enumerate().map(|(j,b)|json!({"time":(s+j as f64*width)*1000.,"ingress":b[0] as f64*8./width,"egress":b[1] as f64*8./width,"internal":b[2] as f64*8./width,"flows":b[3]})).collect::<Vec<_>>(),
 "totals":{"bytes":total,"packets":packets,"flows":count,"sources":groups[0].len(),"exportRecords":exports.len(),"bps":total as f64*8./(e-s),"pps":packets as f64/(e-s)},
 "flowLimit":50,"flowTruncated":count>50,"oldest":oldest,
 "topDevices":devs.iter().map(|(k,v)|json!({"ip":k,"downloadBytes":v[0],"uploadBytes":v[1],"bytes":v[0]+v[1]})).collect::<Vec<_>>(),
 "destinationAsns":orgs.iter().take(25).map(|(k,(h,b,f))|json!({"name":k,"holder":h,"bytes":b,"flows":f})).collect::<Vec<_>>()});
    let mut include = |k: &str| {
        if let Some(v) = i.get(k) {
            enrich.insert(k.into(), v.clone());
        }
    };
    for (k, _) in devs {
        include(&k)
    }
    for (g, name) in
        groups
            .into_iter()
            .zip(["talkers", "destinations", "applications", "protocols"])
    {
        let mut a = g.into_iter().collect::<Vec<_>>();
        a.sort_by_key(|(k, v)| (std::cmp::Reverse(v[0]), k.clone()));
        a.truncate(if name == "destinations" { 100 } else { 25 });
        out[name] = json!(a
            .iter()
            .map(|(k, v)| {
                if name == "talkers" || name == "destinations" {
                    include(k)
                }
                json!({"name":k,"bytes":v[0],"packets":v[1],"flows":v[2]})
            })
            .collect::<Vec<_>>());
    }
    let mut recent=c.prepare("select id,data,received from flows where received>=? and received<? order by received desc,id desc limit 50")?;
    let mut rr = recent.query([s, e])?;
    let mut flows = vec![];
    while let Some(r) = rr.next()? {
        let mut v: V = serde_json::from_str(r.get_ref(1)?.as_str()?)?;
        v["id"] = json!(r.get::<_, i64>(0)?);
        v["received"] = json!(r.get::<_, f64>(2)?);
        for k in ["src", "dst"] {
            include(v[k].as_str().unwrap_or(""))
        }
        flows.push(v);
    }
    out["flows"] = json!(flows);
    out["enrichment"] = json!(enrich);
    Ok(out)
}
fn metadata(base: &str) -> R<V> {
    let mut response = ureq::get(format!("{base}/api/snapshot?minutes=1&includeInterfaces=0"))
        .config()
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .call()?;
    let raw = response
        .body_mut()
        .with_config()
        .limit(4000000)
        .read_to_vec()?;
    let mut value: V = serde_json::from_slice(&raw)?;
    if !value["exporter"]["status"].is_string() {
        return Err("collector".into());
    }
    Ok(
        json!({"exporter":value["exporter"].take(),"enrichmentStatus":value["enrichmentStatus"].take()}),
    )
}
fn page(url: &str, meta: &V) -> R<(Vec<u8>, &'static str, &'static str)> {
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    let js = "application/json";
    if matches!(
        path,
        "/api/snapshot" | "/api/sankey" | "/api/constellations"
    ) {
        let p = form_urlencoded::parse(query.as_bytes())
            .into_owned()
            .collect::<H<_, _>>();
        let get = |k: &str| p.get(k).map(String::as_str).unwrap_or("");
        let num =
            |k: &str, v: f64| -> R<f64> { Ok(if get(k) == "" { v } else { get(k).parse()? }) };
        let t = now();
        let e = num("end", t)?;
        let s = num("start", e - num("minutes", 60.)? * 60.)?;
        if !(s >= 0. && e > s && e <= t + 60. && e - s <= 2678400.) {
            return Err("range".into());
        }
        let dir = if get("direction") == "" {
            "all"
        } else {
            get("direction")
        };
        if !matches!(dir, "all" | "Ingress" | "Egress") {
            return Err("direction".into());
        }
        let enabled = &meta["enrichmentStatus"];
        let i = intel(enabled["rdns"] == true, enabled["asn"] == true)?;
        let c = db("flows")?;
        let mut data = if path == "/api/snapshot" {
            let mut o = overview(&c, &i, s, e)?;
            if get("compare") == "1" {
                let a = overview(&c, &i, s - (e - s), s)?;
                o["previous"] =
                    json!({"totals":a["totals"],"series":a["series"],"start":a["start"],"end":s})
            }
            o
        } else {
            let mut o = diagram(
                &c,
                &i,
                s,
                e,
                path.ends_with("constellations"),
                dir,
                get("includePeers") == "1",
            )?;
            let transit:bool=c.query_row("select exists(select 1 from (select direction from flows where received>=? and received<? order by received desc,id desc limit 50) where direction='Transit')",[s,e],|r|r.get(0))?;
            o["context"] = json!({"hasTransit":transit});
            o
        };
        drop(c);
        if path == "/api/snapshot" {
            data["exporter"] = meta["exporter"].clone();
            data["enrichmentStatus"] = meta["enrichmentStatus"].clone();
        } else {
            let ex = &meta["exporter"];
            data["context"]["exporter"] = json!({"status":ex["status"],"port":ex["port"]});
        }
        return Ok((serde_json::to_vec(&data)?, js, "rust"));
    }
    Err("unknown report".into())
}
fn main() -> R<()> {
    use tiny_http::{Header, Method, Response, Server};
    let bind: std::net::SocketAddrV4 = std::env::var("REPORT_BIND")?.parse()?;
    let origins = std::env::var("DASHBOARD_ORIGINS")?;
    let subnet: std::net::Ipv4Addr = std::env::var("REPORT_LAN")?.parse()?;
    let base = std::env::var("COLLECTOR_URL")?;
    let server = Server::http(bind).map_err(|_| "listen")?;
    let mut cached: Option<(Instant, V)> = None;
    for req in server.incoming_requests() {
        let header = |key: &'static str| {
            req.headers()
                .iter()
                .find(|h| h.field.equiv(key))
                .map(|h| h.value.as_str())
                .unwrap_or("")
        };
        let origin = header("Origin").to_owned();
        let allowed = origins.split(',').any(|o| {
            o == origin
                && o.starts_with("http://")
                && header("Host")
                    == format!("{}:{}", o[7..].split(':').next().unwrap(), bind.port())
        });
        let local = matches!(req.remote_addr(),Some(std::net::SocketAddr::V4(a)) if a.ip().octets()[..3]==subnet.octets()[..3]);
        if !local || !allowed || req.method() != &Method::Get || req.url().len() > 8192 {
            let _ = req.respond(Response::empty(403));
            continue;
        }
        let start = Instant::now();
        // A short collector snapshot also keeps recent DNS and ASN lookups active.
        if cached
            .as_ref()
            .is_none_or(|(ts, _)| ts.elapsed() > Duration::from_secs(5))
        {
            cached = metadata(&base).ok().map(|m| (Instant::now(), m));
        }
        let Some((bytes, mime, kind)) = cached.as_ref().and_then(|(_, m)| page(req.url(), m).ok())
        else {
            let _ = req.respond(Response::empty(503));
            continue;
        };
        let mut r = Response::from_data(bytes);
        for (k, v) in [
            ("Content-Type", mime),
            ("Cache-Control", "no-store"),
            ("Access-Control-Allow-Origin", &origin),
            ("Vary", "Origin"),
            ("X-Content-Type-Options", "nosniff"),
            ("X-SimpleFlow-Engine", kind),
            ("Access-Control-Expose-Headers", "X-SimpleFlow-Engine"),
            (
                "Server-Timing",
                &format!("report;dur={:.1}", start.elapsed().as_secs_f64() * 1000.),
            ),
        ] {
            r.add_header(Header::from_bytes(k, v).unwrap())
        }
        let _ = req.respond(r);
    }
    Ok(())
}
