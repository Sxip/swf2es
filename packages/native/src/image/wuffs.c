// Decodes one PNG, JPEG or GIF through Wuffs, unchanged, into straight
// (not premultiplied) RGBA: a GIF's first frame on its logical screen,
// transparent where the frame does not reach. Wuffs is memory safe, so a
// corrupt image is an error, never a stray read or write; it allocates
// nothing itself, and the decoder, its work buffer and the pixels come
// from root.zig's arena.
#include <stddef.h>
#include <stdint.h>

#define WUFFS_IMPLEMENTATION
#define WUFFS_CONFIG__STATIC_FUNCTIONS
#define WUFFS_CONFIG__MODULES
#define WUFFS_CONFIG__MODULE__BASE
#define WUFFS_CONFIG__MODULE__ADLER32
#define WUFFS_CONFIG__MODULE__CRC32
#define WUFFS_CONFIG__MODULE__DEFLATE
#define WUFFS_CONFIG__MODULE__ZLIB
#define WUFFS_CONFIG__MODULE__PNG
#define WUFFS_CONFIG__MODULE__JPEG
#define WUFFS_CONFIG__MODULE__LZW
#define WUFFS_CONFIG__MODULE__GIF
#include "release/c/wuffs-v0.4.c"

// The formats, as root.zig numbers them.
enum { FORMAT_PNG = 0, FORMAT_JPEG = 1, FORMAT_GIF = 2 };

// Statuses, as root.zig's.
enum { DONE = 0, CORRUPT = -1, NO_MEMORY = -3, FORMAT = -5, SIZE = -6 };

// root.zig's arena: n bytes, 16-aligned, or NULL.
void *swf2es_image_alloc(size_t n);

static wuffs_base__image_decoder *decoder(int format) {
  // Each decoder zeroed by its initialize, which Wuffs asks of memory it did not allocate.
  switch (format) {
  case FORMAT_PNG: {
    wuffs_png__decoder *d = swf2es_image_alloc(sizeof__wuffs_png__decoder());
    if (!d || wuffs_png__decoder__initialize(d, sizeof__wuffs_png__decoder(), WUFFS_VERSION, 0)
                  .repr) {
      return NULL;
    }

    return wuffs_png__decoder__upcast_as__wuffs_base__image_decoder(d);
  }
  case FORMAT_JPEG: {
    wuffs_jpeg__decoder *d = swf2es_image_alloc(sizeof__wuffs_jpeg__decoder());
    if (!d || wuffs_jpeg__decoder__initialize(d, sizeof__wuffs_jpeg__decoder(), WUFFS_VERSION, 0)
                  .repr) {
      return NULL;
    }

    return wuffs_jpeg__decoder__upcast_as__wuffs_base__image_decoder(d);
  }
  case FORMAT_GIF: {
    wuffs_gif__decoder *d = swf2es_image_alloc(sizeof__wuffs_gif__decoder());
    if (!d || wuffs_gif__decoder__initialize(d, sizeof__wuffs_gif__decoder(), WUFFS_VERSION, 0)
                  .repr) {
      return NULL;
    }

    wuffs_base__image_decoder *base = wuffs_gif__decoder__upcast_as__wuffs_base__image_decoder(d);
    // As browsers read GIFs: LZW data past a frame's last pixel is ignored, not an error.
    wuffs_base__image_decoder__set_quirk(base, WUFFS_GIF__QUIRK_IGNORE_TOO_MUCH_PIXEL_DATA, 1);
    return base;
  }
  default:
    return NULL;
  }
}

// As Flash reads a PNG: every chunk's CRC checked, ancillary ones' too,
// which Wuffs leaves unchecked, but IEND's, and a file that stops before
// IEND refused, where Wuffs is done with the last IDAT.
static bool png_chunks(const uint8_t *data, size_t size) {
  wuffs_crc32__ieee_hasher *crc = swf2es_image_alloc(sizeof__wuffs_crc32__ieee_hasher());
  if (!crc || size < 8) {
    return false;
  }

  size_t at = 8;
  while (size - at >= 12) {
    uint32_t length = wuffs_base__peek_u32be__no_bounds_check(data + at);
    if (length > size - at - 12) {
      return false;
    }

    const uint8_t *type = data + at + 4;
    if (memcmp(type, "IEND", 4) == 0) {
      return true;
    }

    if (wuffs_crc32__ieee_hasher__initialize(crc, sizeof__wuffs_crc32__ieee_hasher(),
                                             WUFFS_VERSION, 0)
            .repr ||
        wuffs_crc32__ieee_hasher__update_u32(
            crc, wuffs_base__make_slice_u8((uint8_t *)type, (size_t)length + 4)) !=
            wuffs_base__peek_u32be__no_bounds_check(type + 4 + length)) {
      return false;
    }

    at += (size_t)length + 12;
  }

  return false;
}

int swf2es_image_decode(const uint8_t *data, size_t size, int format, uint64_t limit,
                        uint8_t **out, uint32_t *width, uint32_t *height) {
  wuffs_base__image_decoder *d = decoder(format);
  if (!d) {
    return format < FORMAT_PNG || format > FORMAT_GIF ? FORMAT : NO_MEMORY;
  }

  if (format == FORMAT_PNG && !png_chunks(data, size)) {
    return CORRUPT;
  }

  // The whole file, its end the input's. Checksums are checked, zlib's
  // Adler-32 too, which Chrome ignores but Flash does not.
  wuffs_base__io_buffer src = wuffs_base__ptr_u8__reader((uint8_t *)data, size, true);
  wuffs_base__image_config config = {0};
  if (wuffs_base__image_decoder__decode_image_config(d, &config, &src).repr) {
    return CORRUPT;
  }

  uint32_t w = wuffs_base__pixel_config__width(&config.pixcfg);
  uint32_t h = wuffs_base__pixel_config__height(&config.pixcfg);
  if (w == 0 || h == 0 || (uint64_t)w * h > limit) {
    return SIZE;
  }

  wuffs_base__pixel_config__set(&config.pixcfg, WUFFS_BASE__PIXEL_FORMAT__RGBA_NONPREMUL,
                                WUFFS_BASE__PIXEL_SUBSAMPLING__NONE, w, h);
  size_t bytes = (size_t)w * h * 4;
  uint8_t *pixels = swf2es_image_alloc(bytes);
  if (!pixels) {
    return NO_MEMORY;
  }

  // A PNG's or a JPEG's frame covers every pixel; a GIF's first frame may
  // leave some of the screen uncovered, transparent black.
  if (format == FORMAT_GIF) {
    memset(pixels, 0, bytes);
  }

  wuffs_base__pixel_buffer buffer;
  if (wuffs_base__pixel_buffer__set_from_slice(&buffer, &config.pixcfg,
                                               wuffs_base__make_slice_u8(pixels, bytes))
          .repr) {
    return NO_MEMORY;
  }

  uint64_t work_size = wuffs_base__image_decoder__workbuf_len(d).max_incl;
  if (work_size > SIZE_MAX) {
    return NO_MEMORY;
  }

  uint8_t *work = work_size ? swf2es_image_alloc((size_t)work_size) : NULL;
  if (work_size && !work) {
    return NO_MEMORY;
  }

  if (wuffs_base__image_decoder__decode_frame(d, &buffer, &src, WUFFS_BASE__PIXEL_BLEND__SRC,
                                              wuffs_base__make_slice_u8(work, (size_t)work_size),
                                              NULL)
          .repr) {
    return CORRUPT;
  }

  *out = pixels;
  *width = w;
  *height = h;
  return DONE;
}
