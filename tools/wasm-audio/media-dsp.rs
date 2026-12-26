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
    unsafe { mix(input, matrix, output, count, channels, 2, format, planar) }
}

/// # Safety
/// Как `mix_stereo`, но выходов `outputs` (AC3 до 5.1): матрица — `outputs`
/// строк по `channels` весов, выход — `count` групп по `outputs` чередующихся
/// сэмплов. Сразу за матрицей — свободный рабочий блок на `BLOCK` f32: своего
/// стека у модуля в чужой памяти нет.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mix(
    input: *const u32,
    matrix: *const f64,
    output: *mut f32,
    count: usize,
    channels: usize,
    outputs: usize,
    format: u32,
    planar: u32,
) {
    if format == 3 && planar != 0 {
        unsafe { mix_planar_f32(input, matrix, output, count, channels, outputs) };
        return;
    }
    for i in 0..count {
        for side in 0..outputs {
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
            unsafe { ptr::write(output.add(i * outputs + side), value) };
        }
    }
}

const BLOCK: usize = 256;

/// Плоский f32 — почти весь звук (AC3, E-AC3, DTS, AAC). Канал за каналом
/// блоками: формат, вес и адрес берутся раз на блок, а не на каждый сэмпл.
unsafe fn mix_planar_f32(
    input: *const u32,
    matrix: *const f64,
    output: *mut f32,
    count: usize,
    channels: usize,
    outputs: usize,
) {
    unsafe {
        let sum = matrix.add(channels * outputs) as *mut f32;
        let mut start = 0;
        while start < count {
            let length = if count - start < BLOCK { count - start } else { BLOCK };
            for side in 0..outputs {
                let mut empty = true;
                for channel in 0..channels {
                    let gain = ptr::read(matrix.add(side * channels + channel)) as f32;
                    if gain == 0.0 {
                        continue;
                    }
                    let source = (ptr::read(input.add(channel)) as usize as *const f32).add(start);
                    if empty {
                        for i in 0..length {
                            ptr::write(sum.add(i), ptr::read(source.add(i)) * gain);
                        }
                        empty = false;
                    } else {
                        for i in 0..length {
                            ptr::write(sum.add(i), ptr::read(sum.add(i)) + ptr::read(source.add(i)) * gain);
                        }
                    }
                }
                let target = output.add(start * outputs + side);
                for i in 0..length {
                    ptr::write(target.add(i * outputs), if empty { 0.0 } else { ptr::read(sum.add(i)) });
                }
            }
            start += length;
        }
    }
}

/// # Safety
/// Вход — `count` групп по `channels` чередующихся f32, `planes` — таблица
/// адресов плоскостей кадра кодера (FLTP: AAC, AC3), каждая на `count` f32.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn deinterleave(input: *const f32, planes: *const u32, count: usize, channels: usize) {
    for channel in 0..channels {
        unsafe {
            let plane = ptr::read(planes.add(channel)) as usize as *mut f32;
            for i in 0..count {
                ptr::write(plane.add(i), ptr::read(input.add(i * channels + channel)));
            }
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
        let value = if value > 1.0 {
            1.0
        } else if value >= -1.0 {
            value
        } else if value < -1.0 {
            -1.0
        } else {
            0.0 // не число (битый поток) — тишина
        };
        // Половины округляем вверх, как Math.round в исходном тракте: сдвиг в
        // положительные числа, где отбрасывание дроби — то же, что floor
        let shifted = f64::from(value) * 32767.0 + 32768.5;
        let rounded = unsafe { shifted.to_int_unchecked::<i32>() } - 32768;
        unsafe { ptr::write(output.add(index), rounded as i16) };
    }
}

unsafe fn nal_size(data: *const u8, at: usize, nal_length: usize) -> usize {
    let mut size = 0usize;
    for i in 0..nal_length {
        size = (size << 8) | usize::from(unsafe { ptr::read(data.add(at + i)) });
    }
    size
}

/// # Safety
/// `data` — пакет HEVC длиной `size` (NAL с префиксом длины `nal_length`
/// байт, из hvcC). Вырезает NAL 62/63 (RPU Dolby Vision) на месте и
/// возвращает новую длину. Битый пакет (NAL выходит за конец) не трогает.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn strip_dovi_nals(data: *mut u8, size: usize, nal_length: usize) -> usize {
    if nal_length == 0 || nal_length > 4 {
        return size;
    }
    let mut at = 0usize;
    let mut drop = false;
    while at + nal_length <= size {
        let length = unsafe { nal_size(data, at, nal_length) };
        if at + nal_length + length > size {
            return size;
        }
        if length > 0 {
            let kind = (unsafe { ptr::read(data.add(at + nal_length)) } >> 1) & 0x3f;
            drop |= kind == 62 || kind == 63;
        }
        at += nal_length + length;
    }
    if !drop {
        return size;
    }
    let (mut read, mut write) = (0usize, 0usize);
    while read + nal_length <= size {
        let total = nal_length + unsafe { nal_size(data, read, nal_length) };
        let kind = if total > nal_length { (unsafe { ptr::read(data.add(read + nal_length)) } >> 1) & 0x3f } else { 0 };
        if kind != 62 && kind != 63 {
            // write < read: побайтно вперёд безопасно и без memmove (ему
            // нужен стек, а своего стека у модуля в чужой памяти нет)
            if write != read {
                for k in 0..total {
                    unsafe { ptr::write(data.add(write + k), ptr::read(data.add(read + k))) };
                }
            }
            write += total;
        }
        read += total;
    }
    write
}

/// # Safety
/// Плоскость 10 бит (`u16`, шаг строки `src_stride` в сэмплах) → 8 бит
/// (шаг `dst_stride` байт) через таблицу `lut` на 1024 значения: яркость —
/// кривая PQ/HLG → SDR, цветность — приглушение вокруг 512. Без `lut` — сдвиг.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn plane_10_to_8(
    src: *const u16,
    src_stride: usize,
    dst: *mut u8,
    dst_stride: usize,
    width: usize,
    height: usize,
    lut: *const u8,
) {
    for y in 0..height {
        unsafe {
            let row = src.add(y * src_stride);
            let out = dst.add(y * dst_stride);
            if lut.is_null() {
                for x in 0..width {
                    let v = ptr::read(row.add(x)) & 1023;
                    ptr::write(out.add(x), ((v + 2) >> 2).min(255) as u8);
                }
            } else {
                for x in 0..width {
                    let v = (ptr::read(row.add(x)) & 1023) as usize;
                    ptr::write(out.add(x), ptr::read(lut.add(v)));
                }
            }
        }
    }
}
