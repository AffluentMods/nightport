// The workflow Nightport uses for local images unless the user picks another in Settings: Qwen-Image
// 2.1 with its turbo LoRA (8 steps), the graph of the user's own workflow_api_turbo.json, which runs
// on the models installed in C:\ComfyUI. Prompt, size, seed and file prefix are filled in per image.
import type { Workflow } from './comfy';

export const BUILTIN_WORKFLOW_NAME = 'Qwen-Image 2.1 turbo';

export const BUILTIN_WORKFLOW: Workflow = {
  '1': {
    class_type: 'UNETLoader',
    inputs: { unet_name: 'qwen_image_2.1_int8_convrot.safetensors', weight_dtype: 'default' },
  },
  '3': {
    class_type: 'CLIPLoader',
    inputs: { clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'qwen_image', device: 'default' },
  },
  '4': { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_2.1_vae_bf16.safetensors' } },
  '5': {
    class_type: 'TextEncodeQwenImage21',
    _meta: { title: 'POSITIVE' },
    inputs: { clip: ['3', 0], prompt: '', negative_prompt: '', resolution: 1024 },
  },
  '6': {
    class_type: 'EmptyLatentImage',
    _meta: { title: 'SIZE' },
    inputs: { width: 1024, height: 1024, batch_size: 1 },
  },
  '8': { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['4', 0] } },
  '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'nightport/image' } },
  '10': {
    class_type: 'LoraLoaderModelOnly',
    inputs: {
      model: ['1', 0],
      lora_name: 'qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors',
      strength_model: 1.0,
    },
  },
  '2': { class_type: 'QwenImage21Cache', inputs: { model: ['10', 0], device: 'auto', dtype: 'default' } },
  '11': { class_type: 'RandomNoise', _meta: { title: 'SEED' }, inputs: { noise_seed: 0 } },
  '12': {
    class_type: 'CFGGuider',
    inputs: { model: ['2', 0], positive: ['5', 0], negative: ['5', 1], cfg: 1.0 },
  },
  '13': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
  '14': {
    class_type: 'ManualSigmas',
    inputs: { sigmas: '1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0' },
  },
  '7': {
    class_type: 'SamplerCustomAdvanced',
    inputs: { noise: ['11', 0], guider: ['12', 0], sampler: ['13', 0], sigmas: ['14', 0], latent_image: ['6', 0] },
  },
};
