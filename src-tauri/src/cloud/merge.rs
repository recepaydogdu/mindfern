//! `src/store/merge.ts`in karşılığı; ikisi de `tests/fixtures/shared/merge.json` ile sınanır.

use serde_json::{Map, Value};

/// İki değer aynı mı? `1` ile `1.0` aynıdır: JavaScript ikisini ayırmaz.
pub fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a == b || a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, a)| b.get(key).is_some_and(|b| same(a, b)))
        }
        _ => a == b,
    }
}

/// Üstüne yazılan yazının yeri ve kendisi.
pub type Lost = Vec<(Vec<String>, String)>;

/// `was` iki yanın da gördüğü, `now` kayıttaki, `mine` yeni gelen değerdir. Aynı yere ikisi de
/// yazdıysa yeni gelen kalır, kaybolan `lost`a eklenir.
pub fn merge(was: Option<&Value>, now: &Value, mine: &Value, lost: &mut Lost) -> Value {
    merge_at(was, now, mine, lost, &mut Vec::new())
}

fn merge_at(
    was: Option<&Value>,
    now: &Value,
    mine: &Value,
    lost: &mut Lost,
    path: &mut Vec<String>,
) -> Value {
    if was.is_some_and(|was| same(was, mine)) {
        return now.clone();
    }
    if was.is_some_and(|was| same(was, now)) || same(now, mine) {
        return mine.clone();
    }
    let nothing = Map::new();
    if let (Value::Object(now), Value::Object(mine)) = (now, mine) {
        let was = was.and_then(Value::as_object).unwrap_or(&nothing);
        return Value::Object(merge_fields(was, now, mine, lost, path));
    }
    if let (Some(now), Some(mine)) = (by_id(now), by_id(mine)) {
        if !now.is_empty() || !mine.is_empty() {
            let fields = |list: &[(&str, &Value)]| -> Map<String, Value> {
                list.iter()
                    .map(|(id, item)| ((*id).to_owned(), (*item).clone()))
                    .collect()
            };
            let was = was.and_then(by_id).unwrap_or_default();
            let mut kept = merge_fields(&fields(&was), &fields(&now), &fields(&mine), lost, path);
            // Sıra yeni gelenindir; yalnız kayıtta olanlar sona eklenir.
            let order = mine.iter().chain(&now).map(|(id, _)| *id);
            return order.filter_map(|id| kept.remove(id)).collect();
        }
    }
    if let Value::String(text) = now {
        if !text.trim().is_empty() {
            lost.push((path.clone(), text.clone()));
        }
    }
    mine.clone()
}

/// Her öğesinin kimliği olan liste.
fn by_id(list: &Value) -> Option<Vec<(&str, &Value)>> {
    list.as_array()?
        .iter()
        .map(|item| Some((item.as_object()?.get("id")?.as_str()?, item)))
        .collect()
}

fn merge_fields(
    was: &Map<String, Value>,
    now: &Map<String, Value>,
    mine: &Map<String, Value>,
    lost: &mut Lost,
    path: &mut Vec<String>,
) -> Map<String, Value> {
    let mut out = Map::new();
    // Bir yerde silinen, öbür yerde değiştirilmediyse silinir.
    let untouched = |key: &str, value: &Value| was.get(key).is_some_and(|was| same(was, value));
    for (key, here) in now {
        if let Some(there) = mine.get(key) {
            path.push(key.clone());
            out.insert(key.clone(), merge_at(was.get(key), here, there, lost, path));
            path.pop();
        } else if !untouched(key, here) {
            out.insert(key.clone(), here.clone());
        }
    }
    for (key, there) in mine {
        if !now.contains_key(key) && !untouched(key, there) {
            out.insert(key.clone(), there.clone());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn both_sides_merge_the_same_way() {
        let cases: Value =
            serde_json::from_str(include_str!("../../../tests/fixtures/shared/merge.json"))
                .unwrap();
        let cases = cases.as_array().unwrap();
        assert!(cases.len() > 20);
        for case in cases {
            let mut lost = Vec::new();
            let merged = merge(Some(&case["was"]), &case["now"], &case["mine"], &mut lost);
            assert!(same(&merged, &case["merged"]), "{}: {merged}", case["name"]);
            assert_eq!(json!(lost), case["lost"], "{}", case["name"]);
        }
    }
}
