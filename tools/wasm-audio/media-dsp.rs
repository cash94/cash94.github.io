#![no_std]

use core::panic::PanicInfo;
use core::ptr;

#[panic_handler]
fn panic(_: &PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

unsafe fn sample(base: usize, index: usize, format: u32) -> f32 {
    unsafe {
        match format {
            0 => f32::from(ptr::read((base as *const u8).add(index))),
            1 => f32::from(ptr::read((base as *const i16).add(index))) / 32768.0,
            2 => ptr::read((base as *const i32).add(index)) as f32 / 2147483648.0,
            _ => ptr::read((base as *const f32).add(index)),
        }
    }
}

/// # Safety
/// Все адреса указывают на выделенные FFmpeg буферы в общей памяти WASM.
/// Вход задаётся таблицей адресов каналов либо одним адресом чередующихся
/// сэмплов. Выход содержит `count` пар чередующихся сэмплов.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mix_stereo(
    input: *const u32,
    matrix: *const f64,
    output: *mut f32,
    count: usize,
    channels: usize,
    format: u32,
    planar: u32,
) {
    for i in 0..count {
        for side in 0..2 {
            let mut value = 0.0_f32;
            for channel in 0..channels {
                unsafe {
                    let gain = ptr::read(matrix.add(side * channels + channel));
                    if gain == 0.0 {
                        continue;
                    }
                    let base = ptr::read(input.add(if planar != 0 { channel } else { 0 }));
                    let index = if planar != 0 { i } else { i * channels + channel };
                    let source = sample(base as usize, index, format);
                    value = (f64::from(value) + f64::from(source) * gain) as f32;
                }
            }
            unsafe { ptr::write(output.add(i * 2 + side), value) };
        }
    }
}

/// # Safety
/// Вход содержит `count` стереосэмплов, а выход вмещает весь интервал с шагом
/// `step`. Предыдущие сэмплы отвечают точке -1, позиция начинается с `position`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn resample_stereo(
    input: *const f32,
    output: *mut f32,
    count: usize,
    mut position: f64,
    step: f64,
    left: f32,
    right: f32,
) -> usize {
    let mut written = 0;
    while position < count as f64 - 1.0 + 1e-9 {
        let integer = position as isize;
        let index = integer - isize::from((integer as f64) > position);
        let relative = position - index as f64;
        for side in 0..2 {
            unsafe {
                let prev = if side == 0 { left } else { right };
                let a = if index < 0 { prev } else { ptr::read(input.add(index as usize * 2 + side)) };
                let next = if index + 1 < count as isize {
                    ptr::read(input.add((index + 1) as usize * 2 + side))
                } else {
                    ptr::read(input.add((count - 1) * 2 + side))
                };
                let interpolated = f64::from(a) + (f64::from(next) - f64::from(a)) * relative;
                ptr::write(output.add(written * 2 + side), interpolated as f32);
            }
        }
        position += step;
        written += 1;
    }
    written
}

/// # Safety
/// Вход и выход содержат `count` сэмплов и не пересекаются.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pcm_s16(input: *const f32, output: *mut i16, count: usize) {
    for index in 0..count {
        let value = unsafe { ptr::read(input.add(index)) };
        let scaled = f64::from(value.clamp(-1.0, 1.0)) * 32767.0;
        let integer = scaled as i32;
        let fraction = scaled - f64::from(integer);
        // Половины округляем вверх, как Math.round в исходном тракте.
        let rounded = integer + i32::from(fraction >= 0.5) - i32::from(fraction < -0.5);
        unsafe { ptr::write(output.add(index), rounded as i16) };
    }
}
