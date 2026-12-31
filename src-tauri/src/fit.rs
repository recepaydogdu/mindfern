//! Pencerelerin küçük ya da büyütülmüş ekrana sığması.

use tauri::{PhysicalPosition, PhysicalSize, Runtime, WebviewWindow};

/// Pencere ekrana sığmıyorsa görev çubuğunun üstünde kalan yere göre küçülür. Sığıyorsa yerinden oynamaz.
pub fn to_screen<R: Runtime>(window: &WebviewWindow<R>) {
    let (Ok(Some(screen)), Ok(outer), Ok(inner)) = (
        window.current_monitor(),
        window.outer_size(),
        window.inner_size(),
    ) else {
        return;
    };
    let area = screen.work_area();
    let Some((size, (left, top))) = fitted(area.size, outer, inner) else {
        return;
    };
    let _ = window.set_size(size);
    let _ = window.set_position(PhysicalPosition::new(
        area.position.x + left,
        area.position.y + top,
    ));
}

/// Çerçevesiz boy ve boş yerin içindeki konum; ikisi de ekran noktasıyla, büyütme oranından bağımsızdır.
fn fitted(
    area: PhysicalSize<u32>,
    outer: PhysicalSize<u32>,
    inner: PhysicalSize<u32>,
) -> Option<(PhysicalSize<u32>, (i32, i32))> {
    if outer.width <= area.width && outer.height <= area.height {
        return None;
    }
    let (wide, high) = (outer.width.min(area.width), outer.height.min(area.height));
    // Boy çerçevesiz verilir; çerçevenin payı ikisinin farkıdır.
    let size = PhysicalSize::new(
        wide.saturating_sub(outer.width.saturating_sub(inner.width)),
        high.saturating_sub(outer.height.saturating_sub(inner.height)),
    );
    let place = (
        (area.width - wide) as i32 / 2,
        (area.height - high) as i32 / 2,
    );
    Some((size, place))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1920 × 1080 ekran, altta 48 noktalık görev çubuğu; örnek pencere 1180 × 780, başlığı 31 nokta.
    fn sample_at(scale: f64) -> Option<(PhysicalSize<u32>, (i32, i32))> {
        let px = |points: f64| (points * scale).round() as u32;
        fitted(
            PhysicalSize::new(1920, 1080 - px(48.0)),
            PhysicalSize::new(px(1180.0), px(780.0 + 31.0)),
            PhysicalSize::new(px(1180.0), px(780.0)),
        )
    }

    #[test]
    fn a_window_that_fits_is_left_alone() {
        assert_eq!(sample_at(1.0), None);
        assert_eq!(sample_at(1.25), None);
    }

    #[test]
    fn at_150_percent_the_whole_window_stays_above_the_taskbar() {
        let (size, (left, top)) = sample_at(1.5).unwrap();
        assert_eq!((size.width, left, top), (1770, 75, 0));
        // Başlıkla birlikte tam boş yer kadar.
        assert_eq!(size.height + 47, 1080 - 72);
    }

    #[test]
    fn a_window_too_wide_and_too_tall_fills_the_free_space() {
        let area = PhysicalSize::new(800, 600);
        let found = fitted(
            area,
            PhysicalSize::new(1000, 900),
            PhysicalSize::new(990, 860),
        );
        assert_eq!(found, Some((PhysicalSize::new(790, 560), (0, 0))));
    }
}
