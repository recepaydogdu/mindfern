//! Sesi parçalara bölme ve (model varsa) yazıya çevirme.

use mindfern_lib::speech::{listen, pieces, RATE};
use std::{path::PathBuf, sync::atomic::AtomicBool};

/// Saniyeleri verilen konuşma ve sessizlik; konuşma yerine titreyen bir ses.
fn sound(parts: &[(f32, bool)]) -> Vec<f32> {
    let mut out = Vec::new();
    for (seconds, spoken) in parts {
        for i in 0..(seconds * RATE as f32) as usize {
            let t = i as f32 / RATE as f32;
            let hum = 0.0004 * ((i * 7919 % 1000) as f32 / 500.0 - 1.0);
            let loud = 0.12 + 0.1 * (t * 25.0).sin();
            out.push(if *spoken {
                loud * (t * 1400.0).sin()
            } else {
                hum
            });
        }
    }
    out
}

fn seconds(sound: &[f32]) -> Vec<(f32, f32)> {
    pieces(sound)
        .iter()
        .map(|cut| (cut.start as f32 / RATE as f32, cut.end as f32 / RATE as f32))
        .collect()
}

#[test]
fn silence_has_no_pieces() {
    assert!(pieces(&[]).is_empty());
    assert!(pieces(&sound(&[(20.0, false)])).is_empty());
    let loud: Vec<f32> = sound(&[(20.0, false)]).iter().map(|v| v * 40.0).collect();
    assert!(pieces(&loud).is_empty());
}

#[test]
fn quiet_edges_are_skipped() {
    let cuts = seconds(&sound(&[(10.0, false), (5.0, true), (10.0, false)]));
    assert_eq!(cuts.len(), 1);
    assert!(
        (9.3..10.0).contains(&cuts[0].0) && (15.0..15.7).contains(&cuts[0].1),
        "{cuts:?}"
    );
}

#[test]
fn long_talk_is_cut_at_pauses() {
    let mut parts = Vec::new();
    for _ in 0..20 {
        parts.extend([(6.0, true), (0.7, false)]);
    }
    let cuts = seconds(&sound(&parts));
    for (i, (from, to)) in cuts.iter().enumerate() {
        assert!(to - from <= 30.0, "{cuts:?}");
        assert!(i + 1 == cuts.len() || to - from >= 18.0, "{cuts:?}");
        // Kesik yer konuşmanın değil susmanın içindedir.
        assert!((to % 6.7) > 5.9 || (to % 6.7) < 0.1, "{cuts:?}");
    }
}

#[test]
fn talk_without_pauses_is_still_cut() {
    let cuts = seconds(&sound(&[(100.0, true)]));
    assert!(cuts.iter().all(|(from, to)| to - from <= 30.0), "{cuts:?}");
    assert_eq!(cuts[0].0, 0.0);
    assert!(cuts.windows(2).all(|two| two[0].1 == two[1].0));
    assert!(cuts.last().unwrap().1 >= 99.9);
}

/// `MINDFERN_MODEL` ve `MINDFERN_SOUNDS` verilirse gerçek konuşmayla ölçer. Klasörde her
/// `.wav` dosyasının yanında doğru yazısı `.txt` olarak durur.
#[test]
#[ignore]
fn measure() {
    let model = PathBuf::from(std::env::var("MINDFERN_MODEL").unwrap());
    let dir = PathBuf::from(std::env::var("MINDFERN_SOUNDS").unwrap());
    let language = std::env::var("MINDFERN_LANGUAGE").ok();
    let (mut wrong, mut all, mut heard, mut spent) = (0, 0, 0.0, 0.0);
    let mut files: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|file| file.unwrap().path())
        .filter(|path| path.extension().is_some_and(|end| end == "wav"))
        .collect();
    files.sort();
    for path in files {
        let bytes = std::fs::read(&path).unwrap();
        let at = bytes.windows(4).position(|w| w == b"data").unwrap() + 8;
        let sound: Vec<f32> = bytes[at..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| f32::from(i16::from_le_bytes([p[0], p[1]])) / 32768.0)
            .collect();
        let start = std::time::Instant::now();
        let parts = listen(
            &model,
            &sound,
            language.as_deref(),
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
        spent += start.elapsed().as_secs_f32();
        heard += sound.len() as f32 / RATE as f32;
        let text: Vec<_> = parts.iter().map(|part| part.text.as_str()).collect();
        let right = std::fs::read_to_string(path.with_extension("txt")).unwrap_or_default();
        let (a, b) = (words(&right), words(&text.join(" ")));
        let far = distance(&a, &b);
        println!(
            "{} {}/{}\n  + {}\n  = {}",
            path.display(),
            far,
            a.len(),
            right.trim(),
            text.join(" | ")
        );
        wrong += far;
        all += a.len();
    }
    let long = sound(&[(300.0, true)]);
    let stop = AtomicBool::new(false);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(4));
            stop.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        let start = std::time::Instant::now();
        listen(&model, &long, language.as_deref(), &stop, &mut |_, _| {}).unwrap();
        println!(
            "4. saniyede durduruldu, {:.1} sn'de döndü",
            start.elapsed().as_secs_f32()
        );
    });
    println!("yanlış {wrong}/{all} sözcük, {heard:.0} sn ses, {spent:.1} sn sürdü");
}

fn words(text: &str) -> Vec<String> {
    text.replace('İ', "i")
        .replace('I', "ı")
        .to_lowercase()
        .replace(['\'', '’'], "")
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect()
}

fn distance(a: &[String], b: &[String]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut before = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let next = (before + usize::from(x != y))
                .min(row[j] + 1)
                .min(row[j + 1] + 1);
            before = std::mem::replace(&mut row[j + 1], next);
        }
    }
    row[b.len()]
}
