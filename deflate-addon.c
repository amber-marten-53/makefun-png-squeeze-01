// MIT: a small Node-API bridge to the vendored libdeflate 1.25.
#include <node_api.h>
#include <stdlib.h>
#include "libdeflate.h"

static napi_value compress(napi_env env, napi_callback_info info) {
    size_t argc = 2, input_size = 0;
    napi_value args[2], result;
    void *input = NULL;
    int32_t level = 12;
    bool is_buffer = false;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 2 ||
        napi_is_buffer(env, args[0], &is_buffer) != napi_ok || !is_buffer ||
        napi_get_buffer_info(env, args[0], &input, &input_size) != napi_ok ||
        napi_get_value_int32(env, args[1], &level) != napi_ok || level < 0 || level > 12) {
        napi_throw_type_error(env, NULL, "compress expects a Buffer and level 0..12");
        return NULL;
    }
    struct libdeflate_compressor *compressor = libdeflate_alloc_compressor(level);
    if (!compressor) {
        napi_throw_error(env, NULL, "libdeflate allocation failed");
        return NULL;
    }
    size_t capacity = libdeflate_zlib_compress_bound(compressor, input_size);
    void *output = malloc(capacity);
    if (!output) {
        libdeflate_free_compressor(compressor);
        napi_throw_error(env, NULL, "compression buffer allocation failed");
        return NULL;
    }
    size_t size = libdeflate_zlib_compress(compressor, input, input_size, output, capacity);
    libdeflate_free_compressor(compressor);
    napi_status status = size ? napi_create_buffer_copy(env, size, output, NULL, &result) : napi_generic_failure;
    free(output);
    if (status != napi_ok) {
        napi_throw_error(env, NULL, "compression failed");
        return NULL;
    }
    return result;
}

static napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor property = {"compress", NULL, compress, NULL, NULL, NULL, napi_default, NULL};
    if (napi_define_properties(env, exports, 1, &property) != napi_ok) return NULL;
    return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
