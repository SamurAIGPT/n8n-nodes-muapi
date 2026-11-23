import {
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeOperationError,
  ILoadOptionsFunctions,
  INodePropertyOptions,
} from 'n8n-workflow';

import { submitTask, pollForResult, MODEL_REGISTRY } from '../../utils/MuapiClient';

// ─── Payload builder (standalone, takes the execute context) ─────────────────

function buildPayload(
  ctx: IExecuteFunctions,
  category: string,
  model: string,
  itemIndex: number,
): Record<string, unknown> {
  const get = (name: string) => ctx.getNodeParameter(name, itemIndex);

  if (category === 'textToImage') {
    const prompt = get('prompt') as string;
    const base: Record<string, unknown> = { prompt };

    const isWH = [
      'flux-dev', 'flux-schnell', 'flux-krea',
      'flux-2-dev', 'flux-2-pro', 'flux-2-flex',
      'flux-2-klein-4b', 'flux-2-klein-9b',
      'flux-2-klein-4b-turbo', 'flux-2-klein-9b-turbo',
      'hidream-fast', 'hidream-dev', 'hidream-full',
      'wan2.1-t2i', 'sdxl', 'perfect-pony', 'neta-lumina', 'ai-anime',
    ].includes(model);

    if (isWH) {
      base.width = get('width');
      base.height = get('height');
      base.num_images = get('num_images');
    } else if (model === 'gpt4o-t2i') {
      base.num_images = get('num_images');
    } else {
      base.aspect_ratio = get('aspect_ratio');
      if (['flux-kontext-dev', 'flux-kontext-pro', 'flux-kontext-max'].includes(model)) {
        base.num_images = get('num_images');
      }
    }
    return base;
  }

  if (category === 'imageToImage') {
    if (model === 'flux-kontext-effects') {
      return {
        name: get('name'),
        image_url: get('effects_image_url'),
      };
    }
    const payload: Record<string, unknown> = {
      prompt: get('i2i_prompt'),
      images_list: (get('images_list') as string)
        .split(',')
        .map((u: string) => u.trim())
        .filter(Boolean),
    };
    if (['flux-kontext-dev-i2i', 'flux-kontext-pro-i2i', 'flux-kontext-max-i2i'].includes(model)) {
      payload.aspect_ratio = get('i2i_aspect_ratio');
    }
    return payload;
  }

  if (category === 'textToVideo') {
    const payload: Record<string, unknown> = { prompt: get('t2v_prompt') };
    if (['sora-2-t2v', 'sora-2-pro-t2v', 'sora-2-std-t2v', 'sora-2-storyboard'].includes(model)) {
      payload.mode = get('sora_mode');
      payload.seconds = get('sora_seconds');
      payload.size = get('sora_size');
    } else if (['wan2.1-t2v', 'wan2.2-t2v', 'wan2.5-t2v', 'wan2.6-t2v', 'wan2.7-t2v'].includes(model)) {
      payload.prompt_optimizer = get('prompt_optimizer');
    } else {
      payload.aspect_ratio = get('t2v_aspect_ratio');
      // Models that DON'T expose resolution + duration sliders together
      const excludedFromRes = [
        'veo3', 'veo3-fast', 'veo3.1', 'veo3.1-fast', 'veo3.1-4k', 'veo3.1-lite', 'veo4',
        'minimax-hailuo-02-std-t2v', 'minimax-hailuo-02-pro-t2v',
        'minimax-hailuo-2.3-pro-t2v', 'minimax-hailuo-2.3-std-t2v',
        'hunyuan-t2v', 'hunyuan-fast-t2v',
        'pixverse-v4.5-t2v', 'pixverse-v5-t2v', 'pixverse-v5.5-t2v', 'pixverse-v6-t2v',
        'seedance-v2.0-t2v', 'seedance-2-t2v', 'seedance-2-t2v-fast',
        'seedance-2-vip-t2v', 'seedance-2-vip-t2v-fast',
        'ltx-2-pro-t2v', 'ltx-2-fast-t2v', 'ltx-2-19b-t2v', 'ltx-2.3-t2v', 'ltx-2.5-fast-t2v', 'ltx-2.5-pro-t2v',
        'ovi-t2v', 'grok-t2v',
      ];
      if (!excludedFromRes.includes(model)) {
        payload.resolution = get('t2v_resolution');
        payload.duration = get('t2v_duration');
      }
    }
    return payload;
  }

  if (category === 'imageToVideo') {
    const payload: Record<string, unknown> = { prompt: get('i2v_prompt') };
    if (model === 'seedance-2.0-omni-ref' || model === 'seedance-v2.0-omni-ref') {
      payload.aspect_ratio = get('omni_aspect_ratio');
      payload.duration = get('omni_duration');
      const imgList = (get('omni_images_list') as string).split(',').map((u: string) => u.trim()).filter(Boolean);
      if (imgList.length) payload.images_list = imgList;
      const vidList = (get('omni_video_files') as string).split(',').map((u: string) => u.trim()).filter(Boolean);
      if (vidList.length) payload.video_files = vidList;
      const audList = (get('omni_audio_files') as string).split(',').map((u: string) => u.trim()).filter(Boolean);
      if (audList.length) payload.audio_files = audList;
      return payload;
    } else if (I2V_LIST_MODELS.includes(model)) {
      payload.images_list = (get('i2v_images_list') as string)
        .split(',')
        .map((u: string) => u.trim())
        .filter(Boolean);
    } else {
      payload.image_url = get('i2v_image_url');
    }
    // Models that DON'T expose aspect_ratio + resolution + duration sliders together
    const excludedFromFull = [
      'veo3-i2v', 'veo3-fast-i2v', 'veo3.1-i2v', 'veo3.1-fast-i2v', 'veo3.1-ref',
      'veo3.1-lite-i2v', 'veo4-i2v',
      'wan2.1-i2v', 'wan2.1-ref', 'wan2.2-i2v', 'wan2.2-spicy-i2v',
      'wan2.5-i2v', 'wan2.5-i2v-fast', 'wan2.6-i2v', 'wan2.7-i2v', 'wan2.7-ref',
      'midjourney-v7-i2v',
      'sora-2-i2v', 'sora-2-pro-i2v', 'sora-2-std-i2v',
      'hunyuan-i2v',
      'pixverse-v4.5-i2v', 'pixverse-v5-i2v', 'pixverse-v5.5-i2v',
      'pixverse-v6-i2v', 'pixverse-v6-transition',
      'seedance-v2.0-i2v',
      'seedance-2.0-new-omni', 'seedance-2.0-new-first-last',
      'seedance-2-i2v', 'seedance-2-i2v-fast',
      'seedance-2-first-last-frame', 'seedance-2-vip-i2v',
      'ltx-2-pro-i2v', 'ltx-2-fast-i2v', 'ltx-2-19b-i2v', 'ltx-2.3-i2v', 'ltx-2.5-fast-i2v', 'ltx-2.5-pro-i2v',
      'kling-v3-4k-i2v', 'kling-v3-omni-pro-i2v', 'kling-v3-omni-std-i2v', 'kling-v3-omni-4k-i2v',
      'happy-horse-1080-i2v', 'happy-horse-720-i2v', 'happy-horse-1080-ref',
      'ovi-i2v',
    ];
    if (!excludedFromFull.includes(model)) {
      payload.aspect_ratio = get('i2v_aspect_ratio');
      payload.resolution = get('i2v_resolution');
      payload.duration = get('i2v_duration');
    } else if ([
      'veo3-i2v', 'veo3-fast-i2v', 'veo3.1-i2v', 'veo3.1-fast-i2v', 'veo4-i2v',
      'runway-i2v', 'runway-act-two-i2v',
      'kling-v3-pro-i2v', 'kling-v3-std-i2v', 'kling-v3-4k-i2v',
      'kling-v3-omni-pro-i2v', 'kling-v3-omni-std-i2v', 'kling-v3-omni-4k-i2v',
    ].includes(model)) {
      payload.aspect_ratio = get('i2v_aspect_ratio');
    }
    return payload;
  }

  if (category === 'imageTo3D') {
    const prompt = ((get('threeD_prompt') as string) || '').trim();
    const payload: Record<string, unknown> = {};
    if (prompt) payload.prompt = prompt;
    const imgList = ((get('threeD_images_list') as string) || '')
      .split(',').map((u: string) => u.trim()).filter(Boolean);
    if (imgList.length) {
      if (model.includes('multi') || model.includes('multiview')) {
        payload.images_list = imgList;
      } else {
        payload.image_url = imgList[0];
      }
    }
    return payload;
  }

  if (category === 'imageEnhance') {
    if (model === 'face-swap-image') {
      return {
        image_url: get('faceswap_image_url'),
        swap_url: get('faceswap_swap_url'),
      };
    }
    if (model === 'object-erase') {
      return {
        image_url: get('erase_image_url'),
        mask_image_url: get('erase_mask_url'),
      };
    }
    if (model === 'product-shot') {
      return {
        image_url: get('product_image_url'),
        scene_description: get('scene_description'),
      };
    }
    if (model === 'anime') {
      return {
        prompt: get('anime_prompt'),
        width: get('anime_width'),
        height: get('anime_height'),
      };
    }
    if (model === 'seedance-2-character') {
      const payload: Record<string, unknown> = {
        images_list: (get('char_images_list') as string)
          .split(',')
          .map((u: string) => u.trim())
          .filter(Boolean),
        outfit_description: get('char_outfit_description'),
      };
      const name = (get('char_character_name') as string).trim();
      if (name) payload.character_name = name;
      return payload;
    }
    return { image_url: get('enhance_image_url') };
  }

  if (category === 'videoEdit') {
    if (model === 'wan-effects') {
      return {
        prompt: get('wan_prompt'),
        image_url: get('wan_image_url'),
        name: get('wan_effect_name'),
        aspect_ratio: get('wan_aspect_ratio'),
        quality: get('wan_quality'),
        resolution: get('wan_resolution'),
        duration: get('wan_duration'),
      };
    }
    if (model === 'face-swap-video') {
      return {
        image_url: get('vfaceswap_image_url'),
        video_url: get('vfaceswap_video_url'),
        target_gender: get('vfaceswap_target_gender'),
      };
    }
    if (model === 'dress-change') {
      return {
        model_image_url: get('dress_model_image_url'),
        garment_image_url: get('dress_garment_image_url'),
      };
    }
    if (model === 'ai-clipping') {
      return {
        video_url: get('clip_video_url'),
        num_highlights: get('clip_num_highlights'),
        aspect_ratio: get('clip_aspect_ratio'),
      };
    }
    if (model === 'lipsync' || model.startsWith('lipsync-') || model === 'omnihuman-2-0') {
      return {
        video_url: get('lipsync_video_url'),
        audio_url: get('lipsync_audio_url'),
      };
    }
  }

  if (category === 'audio') {
    if (model === 'suno-create') {
      return {
        style: get('suno_style'),
        prompt: get('suno_prompt') || undefined,
        model: get('suno_model'),
        instrumental: get('suno_instrumental'),
      };
    }
    if (['suno-remix', 'suno-extend'].includes(model)) {
      const p: Record<string, unknown> = { track_id: get('suno_track_id') };
      if (model === 'suno-remix') {
        p.style = get('suno_remix_style');
      }
      return p;
    }
    if (['elevenlabs-v4', 'fish-s2-1-pro', 'lyria-3-pro', 'lyria-3', 'lyria-2', 'suno-speech', 'gemini-3-8-flash-tts', 'gemini-3-8-flash-lite-tts', 'gemini-3-1-flash-tts', 'gemini-2-5-pro-tts', 'elevenlabs-v4-turbo', 'elevenlabs-tts-turbo-2-5', 'elevenlabs-dialogue-v3', 'minimax-music-3.0', 'suno-voice-clone'].includes(model)) {
      const p: Record<string, unknown> = { prompt: get('audio_prompt') };
      if (model === 'elevenlabs-v4' || model === 'elevenlabs-v4-turbo' || model === 'elevenlabs-tts-turbo-2-5') p.voice_id = get('audio_voice_eleven');
      if (model === 'fish-s2-1-pro') p.voice_id = get('audio_voice_fish');
      return p;
    }
    if (model === 'mmaudio-t2a') {
      return {
        prompt: get('audio_prompt'),
        duration: get('audio_duration'),
      };
    }
    if (model === 'mmaudio-v2v') {
      return {
        prompt: get('audio_prompt'),
        video_url: get('audio_video_url'),
        duration: get('audio_duration'),
      };
    }
  }

  return {};
}

// ─── Category options ─────────────────────────────────────────────────────────

const CATEGORY_OPTIONS: INodePropertyOptions[] = [
  { value: 'textToImage', name: 'Text to Image' },
  { value: 'imageToImage', name: 'Image to Image' },
  { value: 'textToVideo', name: 'Text to Video' },
  { value: 'imageToVideo', name: 'Image to Video' },
  { value: 'imageEnhance', name: 'Image Enhance' },
  { value: 'videoEdit', name: 'Video Edit' },
  { value: 'audio', name: 'Audio' },
  { value: 'imageTo3D', name: 'Image/Text to 3D' },
];

// ─── Helper to build displayOptions "show" for a model ───────────────────────

function showWhen(
  category: string,
  models: string[],
): { show: { category: string[]; model: string[] } } {
  return { show: { category: [category], model: models } };
}

// ─── Shared parameter groups ──────────────────────────────────────────────────

// T2V models that accept prompt + aspect_ratio
const T2V_ASPECT_MODELS = [
  // Veo
  'veo3', 'veo3-fast', 'veo3.1', 'veo3.1-fast', 'veo3.1-4k', 'veo3.1-lite', 'veo4',
  // Kling
  'kling-master-t2v', 'kling-v2.5-pro-t2v', 'kling-v2.6-pro-t2v',
  'kling-v3-pro-t2v', 'kling-v3-std-t2v', 'kling-v3-4k-t2v',
  'kling-v3-omni-pro-t2v', 'kling-v3-omni-std-t2v', 'kling-v3-omni-4k-t2v',
  'kling-o1-t2v', 'kling-4.0-t2v', 'kling-4.0-flash-t2v',
  // Seedance
  'seedance-pro-t2v', 'seedance-pro-t2v-fast', 'seedance-lite-t2v',
  'seedance-v1.5-pro-t2v', 'seedance-v1.5-pro-t2v-fast',
  'seedance-v2.0-t2v',
  'seedance-2-t2v', 'seedance-2-t2v-fast',
  'seedance-2-vip-t2v', 'seedance-2-vip-t2v-fast',
  'seedance-2.5-flash-t2v', 'seedance-2.5-flash-spicy-t2v', 'seedance-2.5-flash-intl-t2v',
  // Sora
  'sora', 'sora-2-t2v', 'sora-2-pro-t2v', 'sora-2-std-t2v', 'sora-2-storyboard',
  // Hunyuan / Runway
  'hunyuan-t2v', 'hunyuan-fast-t2v', 'runway-t2v',
  // Pixverse / Vidu
  'pixverse-v4.5-t2v', 'pixverse-v5-t2v', 'pixverse-v5.5-t2v', 'pixverse-v6-t2v', 'pixverse-v6-max-t2v',
  'vidu-v2.0-t2v', 'vidu-q2-pro-t2v', 'vidu-q2-turbo-t2v',
  'vidu-q3-pro-t2v', 'vidu-q3-turbo-t2v',
  // MiniMax / LTX
  'minimax-hailuo-02-std-t2v', 'minimax-hailuo-02-pro-t2v',
  'minimax-hailuo-2.3-pro-t2v', 'minimax-hailuo-2.3-std-t2v',
  'minimax-h3-spicy-t2v', 'minimax-h3-max-spicy-t2v', 'minimax-h3-max-turbo-spicy-t2v',
  'ltx-2-pro-t2v', 'ltx-2-fast-t2v', 'ltx-2-19b-t2v', 'ltx-2.3-t2v', 'ltx-2.5-fast-t2v', 'ltx-2.5-pro-t2v',
  // Other
  'ovi-t2v', 'grok-t2v', 'grok-imagine-video-1-5-t2v', 'grok-imagine-video-1-5-lite-t2v',
  'gemini-omni-flash-1-2-t2v', 'gemini-omni-t2v', 'gemini-omni-flash-1-1-t2v', 'flux-3-t2v',
  'wan3.0-t2v', 'wan3.0-prime-t2v', 'wan3.0-spicy-t2v', 'minimax-h3-t2v',
  'happy-horse-1080-t2v', 'happy-horse-720-t2v', 'happy-horse-1-t2v',
  'seedance-2.5-t2v-480p', 'seedance-2.5-t2v-1080p', 'seedance-2.5-t2v-4k',
];

// I2V models that take image_url (single image) — most newer image-to-video models
const I2V_BASIC_MODELS = [
  // Veo
  'veo3-i2v', 'veo3-fast-i2v', 'veo3.1-i2v', 'veo3.1-fast-i2v',
  'veo3.1-ref', 'veo3.1-lite-i2v',
  'gemini-omni-flash-1-2-i2v', 'gemini-omni-flash-1-1-i2v', 'wan3.0-prime-i2v', 'happy-horse-1-i2v',
  // Runway / Hunyuan / Midjourney / Leonardo / OVI / Grok
  'runway-i2v', 'runway-act-two-i2v',
  'midjourney-v7-i2v', 'hunyuan-i2v',
  'leonardo-motion', 'ovi-i2v', 'grok-i2v',
  'grok-imagine-video-1-5-i2v',
  // Kling i2v (uses image_url)
  'kling-v2.1-std-i2v', 'kling-v2.1-pro-i2v', 'kling-v2.1-master-i2v',
  'kling-v2.5-pro-i2v', 'kling-v2.5-std-i2v', 'kling-v2.6-pro-i2v',
  'kling-v3-pro-i2v', 'kling-v3-std-i2v',
  'kling-o1-i2v', 'kling-o1-std-i2v', 'kling-o1-ref',
  'kling-4.0-keyframe',
  // Seedance v2 single-image variants
  'seedance-v2.0-i2v',
  'seedance-2.0-new-omni', 'seedance-2.0-new-first-last',
  'seedance-2.5-flash-i2v', 'seedance-2.5-flash-spicy-i2v', 'seedance-2.5-flash-intl-i2v',
  // MiniMax / Hailuo
  'minimax-hailuo-02-std-i2v', 'minimax-hailuo-02-pro-i2v',
  'minimax-hailuo-2.3-pro-i2v', 'minimax-hailuo-2.3-std-i2v',
  'minimax-hailuo-2.3-fast',
  'minimax-h3-max-spicy-i2v',
  // LTX
  'ltx-2-pro-i2v', 'ltx-2-fast-i2v', 'ltx-2-19b-i2v', 'ltx-2.3-i2v', 'ltx-2.5-fast-i2v', 'ltx-2.5-pro-i2v',
  // InfiniteTalk / Effects
  'infinitetalk-i2v', 'video-effects', 'wan-effects',
  // Vidu Q4 image-to-video (single image_url)
  'vidu-q4-i2v',
];

// I2V models that take images_list (array of URLs)
const I2V_LIST_MODELS = [
  'veo4-i2v',
  'gemini-omni-flash-1-2-ref', 'gemini-omni-flash-1-1-ref', 'wan3.0-ref', 'happy-horse-1-ref',
  'sora-2-i2v', 'sora-2-pro-i2v', 'sora-2-std-i2v',
  'kling-v3-4k-i2v', 'kling-v3-omni-pro-i2v',
  'kling-v3-omni-std-i2v', 'kling-v3-omni-4k-i2v',
  'kling-4.0-ref',
  // Seedance 2
  'seedance-2-i2v', 'seedance-2-i2v-fast', 'seedance-2-first-last-frame',
  'seedance-2-vip-i2v',
  'seedance-2.5-flash-flf', 'seedance-2.5-flash-ref',
  // Pixverse
  'pixverse-v4.5-i2v', 'pixverse-v5-i2v', 'pixverse-v5.5-i2v',
  'pixverse-v6-i2v', 'pixverse-v6-transition', 'pixverse-v6-max-i2v',
  // MiniMax H3
  'minimax-h3-spicy-i2v',
  // Vidu
  'vidu-v2.0-i2v', 'vidu-q1-ref', 'vidu-q2-pro-i2v', 'vidu-q2-turbo-i2v',
  'vidu-q2-ref', 'vidu-q2-start-end', 'vidu-q3-pro-i2v', 'vidu-q3-turbo-i2v',
  'vidu-q3-flf', 'vidu-q4-ref',
  // Wan
  'wan2.1-i2v', 'wan2.1-ref', 'wan2.2-i2v', 'wan2.2-spicy-i2v',
  'wan2.5-i2v', 'wan2.5-i2v-fast', 'wan2.6-i2v', 'wan2.7-i2v', 'wan2.7-ref',
  // Seedance older — uses images_list
  'seedance-pro-i2v', 'seedance-pro-i2v-fast', 'seedance-lite-i2v',
  'seedance-lite-ref',
  'seedance-v1.5-pro-i2v', 'seedance-v1.5-pro-i2v-fast',
  'seedance-v2.0-omni-ref',
  // Happy Horse
  'happy-horse-1080-i2v', 'happy-horse-720-i2v', 'happy-horse-1080-ref',
];

// I2I models that send images via images_list (array) + aspect_ratio
const KONTEXT_I2I_MODELS = [
  // Flux Kontext
  'flux-kontext-dev-i2i', 'flux-kontext-pro-i2i', 'flux-kontext-max-i2i',
  // Flux 2 Edit
  'flux-2-dev-edit', 'flux-2-pro-edit', 'flux-2-flex-edit',
  'flux-2-klein-4b-edit', 'flux-2-klein-9b-edit',
  'flux-3-klein-edit', 'flux-3-i2i',
  'gpt-image-2.6-flare-i2i', 'gpt-image-2.6-sunburst-i2i',
  'gpt-image-2.5-flare-i2i', 'gpt-image-2.5-sunburst-i2i',
  // Seedream edits
  'seedream-edit-v4', 'seedream-edit-v4.5', 'seedream-5-edit',
  'seedream-5.5-edit', 'seedream-5.5-layer',
  'seedream-5.0-flash-edit', 'seedream-5.0-flash-layerize',
  'wan3.0-edit', 'face-expression-change',
  'minimax-h3-image-edit', 'minimax-h3-image-highspeed-edit',
  // Qwen edits
  'qwen-edit', 'qwen-edit-2511', 'qwen-edit-plus', 'qwen-edit-plus-lora',
  'qwen-2.0-edit', 'qwen-2.0-pro-edit',
  'qwen3-i2i', 'qwen3-pro-i2i', 'qwen2-1-i2i',
  // Nano-banana edits
  'nano-banana-edit', 'nano-banana-effects',
  'nano-banana-2-edit', 'nano-banana-2-1-edit', 'nano-banana-pro-edit',
  // Kling o3
  'kling-o3-edit',
  // Wan edits
  'wan2.5-edit', 'wan2.6-edit', 'wan2.7-edit', 'wan2.7-edit-pro',
  // Other
  'vidu-q2-ref-image', 'seedance-2-character',
];

// T2I models that need width/height (rather than aspect_ratio)
const BASIC_IMAGE_MODELS = [
  // Flux 1.x
  'flux-dev', 'flux-schnell', 'flux-krea',
  // Flux 2
  'flux-2-dev', 'flux-2-pro', 'flux-2-flex',
  'flux-2-klein-4b', 'flux-2-klein-9b',
  'flux-2-klein-4b-turbo', 'flux-2-klein-9b-turbo',
  // HiDream
  'hidream-fast', 'hidream-dev', 'hidream-full',
  // Wan (only 2.1 uses w/h)
  'wan2.1-t2i',
  // Open-weight base models
  'sdxl', 'perfect-pony', 'neta-lumina', 'ai-anime',
];

export class MuapiPredictor implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'MuAPI',
    name: 'muapiPredictor',
    icon: 'file:muapi-logo.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["category"] + " — " + $parameter["model"]}}',
    description: 'Generate images, videos, and audio with MuAPI generative media AI',
    defaults: {
      name: 'MuAPI',
    },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [
      {
        name: 'muapiApi',
        required: true,
      },
    ],
    properties: [
      // ── Category ───────────────────────────────────────────────────────────
      {
        displayName: 'Category',
        name: 'category',
        type: 'options',
        noDataExpression: true,
        options: CATEGORY_OPTIONS,
        default: 'textToImage',
        description: 'Type of generative task',
      },

      // ── Model ──────────────────────────────────────────────────────────────
      {
        displayName: 'Model',
        name: 'model',
        type: 'options',
        typeOptions: {
          loadOptionsDependsOn: ['category'],
          loadOptionsMethod: 'getModelsForCategory',
        },
        default: '',
        required: true,
        description: 'AI model to use for generation',
      },

      // ══════════════════════════════════════════════════════════════════════
      // TEXT TO IMAGE PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      // prompt — shared across most T2I models
      {
        displayName: 'Prompt',
        name: 'prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        required: true,
        description: 'Text description of the image to generate',
        displayOptions: {
          show: {
            category: ['textToImage'],
          },
        },
      },

      // width / height — for pixel-based models
      {
        displayName: 'Width',
        name: 'width',
        type: 'number',
        default: 1024,
        description: 'Image width in pixels',
        displayOptions: showWhen('textToImage', BASIC_IMAGE_MODELS),
      },
      {
        displayName: 'Height',
        name: 'height',
        type: 'number',
        default: 1024,
        description: 'Image height in pixels',
        displayOptions: showWhen('textToImage', BASIC_IMAGE_MODELS),
      },

      // aspect_ratio — for kontext/reve/midjourney/wan/seedream
      {
        displayName: 'Aspect Ratio',
        name: 'aspect_ratio',
        type: 'options',
        options: [
          { value: '1:1', name: '1:1 (Square)' },
          { value: '16:9', name: '16:9 (Landscape)' },
          { value: '9:16', name: '9:16 (Portrait)' },
          { value: '4:3', name: '4:3' },
          { value: '3:4', name: '3:4' },
          { value: '3:2', name: '3:2' },
          { value: '2:3', name: '2:3' },
          { value: '21:9', name: '21:9 (Ultrawide)' },
          { value: '9:21', name: '9:21' },
        ],
        default: '1:1',
        description: 'Aspect ratio of the output image',
        // Aspect-ratio T2I models — everything not in BASIC_IMAGE_MODELS
        displayOptions: showWhen('textToImage', [
          'flux-kontext-dev', 'flux-kontext-pro', 'flux-kontext-max',
          'midjourney-v7-t2i', 'midjourney-v7', 'midjourney-v8', 'midjourney-niji',
          'reve',
          'seedream-v3', 'seedream-v4', 'seedream-v4.5', 'seedream-5',
          'qwen-image', 'qwen-2.0', 'qwen-2.0-pro',
          'nano-banana', 'nano-banana-pro', 'nano-banana-2', 'nano-banana-2-1',
          'imagen4', 'imagen4-fast', 'imagen4-ultra',
          'gpt-image-1.5', 'gpt-image-2',
          'kling-o1-t2i', 'kling-o3',
          'hunyuan-image-2.1', 'hunyuan-image-3.0',
          'ideogram-v3', 'ideogram-v4',
          'z-image-base', 'z-image-turbo',
          'leonardo-lucid', 'leonardo-phoenix',
          'grok', 'grok-quality',
          'chroma',
          'wan2.5-t2i', 'wan2.6-t2i', 'wan2.7-t2i', 'wan2.7-t2i-pro',
        ]),
      },

      // num_images
      {
        displayName: 'Number of Images',
        name: 'num_images',
        type: 'options',
        options: [
          { value: 1, name: '1' },
          { value: 2, name: '2' },
          { value: 3, name: '3' },
          { value: 4, name: '4' },
        ],
        default: 1,
        description: 'Number of images to generate',
        displayOptions: showWhen('textToImage', [
          ...BASIC_IMAGE_MODELS,
          'flux-kontext-dev', 'flux-kontext-pro', 'flux-kontext-max',
          'gpt4o-t2i',
        ]),
      },

      // ══════════════════════════════════════════════════════════════════════
      // IMAGE TO IMAGE PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      {
        displayName: 'Prompt',
        name: 'i2i_prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        required: true,
        description: 'Text instruction for image editing',
        displayOptions: {
          show: {
            category: ['imageToImage'],
          },
        },
      },

      // images_list — for kontext i2i models (comma-separated URLs)
      {
        displayName: 'Input Image URL(s)',
        name: 'images_list',
        type: 'string',
        default: '',
        required: true,
        description: 'URL(s) of input images. For multiple images separate with commas.',
        displayOptions: showWhen('imageToImage', [
          ...KONTEXT_I2I_MODELS,
          'gpt4o-i2i', 'gpt4o-edit', 'midjourney-v7-i2i',
          'midjourney-v7-style', 'midjourney-v7-omni', 'reve-edit',
          'seededit', 'qwen-edit',
        ]),
      },

      // aspect_ratio for i2i
      {
        displayName: 'Aspect Ratio',
        name: 'i2i_aspect_ratio',
        type: 'options',
        options: [
          { value: '1:1', name: '1:1 (Square)' },
          { value: '16:9', name: '16:9 (Landscape)' },
          { value: '9:16', name: '9:16 (Portrait)' },
          { value: '4:3', name: '4:3' },
          { value: '3:4', name: '3:4' },
          { value: '3:2', name: '3:2' },
          { value: '2:3', name: '2:3' },
          { value: '21:9', name: '21:9 (Ultrawide)' },
          { value: '9:21', name: '9:21' },
        ],
        default: '1:1',
        description: 'Aspect ratio of the output image',
        displayOptions: showWhen('imageToImage', KONTEXT_I2I_MODELS),
      },

      // effect — for flux-kontext-effects
      {
        displayName: 'Effect Name',
        name: 'name',
        type: 'string',
        default: '',
        required: true,
        description: 'Name of the effect to apply (e.g. "ghiblify", "anime")',
        displayOptions: showWhen('imageToImage', ['flux-kontext-effects']),
      },
      {
        displayName: 'Image URL',
        name: 'effects_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the image to apply the effect to',
        displayOptions: showWhen('imageToImage', ['flux-kontext-effects']),
      },

      // ══════════════════════════════════════════════════════════════════════
      // TEXT TO VIDEO PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      {
        displayName: 'Prompt',
        name: 't2v_prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        required: true,
        description: 'Text description of the video to generate',
        displayOptions: {
          show: {
            category: ['textToVideo'],
          },
        },
      },

      {
        displayName: 'Aspect Ratio',
        name: 't2v_aspect_ratio',
        type: 'options',
        options: [
          { value: '16:9', name: '16:9 (Landscape)' },
          { value: '9:16', name: '9:16 (Portrait)' },
          { value: '1:1', name: '1:1 (Square)' },
          { value: '4:3', name: '4:3' },
          { value: '3:4', name: '3:4' },
          { value: '21:9', name: '21:9 (Ultrawide)' },
        ],
        default: '16:9',
        description: 'Aspect ratio of the output video',
        displayOptions: showWhen('textToVideo', T2V_ASPECT_MODELS),
      },

      {
        displayName: 'Resolution',
        name: 't2v_resolution',
        type: 'options',
        options: [
          { value: '480p', name: '480p' },
          { value: '720p', name: '720p' },
          { value: '1080p', name: '1080p' },
        ],
        default: '720p',
        description: 'Video resolution',
        displayOptions: showWhen('textToVideo', [
          'runway-t2v', 'seedance-pro-fast-t2v', 'seedance-v15-pro-t2v',
          'kling-v3-pro-t2v', 'kling-v3-std-t2v',
        ]),
      },

      {
        displayName: 'Duration (seconds)',
        name: 't2v_duration',
        type: 'number',
        default: 5,
        description: 'Video duration in seconds',
        displayOptions: showWhen('textToVideo', [
          'runway-t2v', 'seedance-pro-fast-t2v', 'seedance-v15-pro-t2v',
          'kling-v3-pro-t2v', 'kling-v3-std-t2v',
        ]),
      },

      // Sora 2 specific
      {
        displayName: 'Mode',
        name: 'sora_mode',
        type: 'options',
        options: [
          { value: 'stable', name: 'Stable' },
          { value: 'budget', name: 'Budget' },
        ],
        default: 'stable',
        displayOptions: showWhen('textToVideo', ['sora-2-t2v', 'sora-2-pro-t2v', 'sora-2-std-t2v', 'sora-2-storyboard']),
      },
      {
        displayName: 'Seconds',
        name: 'sora_seconds',
        type: 'options',
        options: [
          { value: '10', name: '10s' },
          { value: '15', name: '15s' },
        ],
        default: '10',
        displayOptions: showWhen('textToVideo', ['sora-2-t2v', 'sora-2-pro-t2v', 'sora-2-std-t2v', 'sora-2-storyboard']),
      },
      {
        displayName: 'Size',
        name: 'sora_size',
        type: 'options',
        options: [
          { value: '720x1280', name: '720x1280 (Portrait)' },
          { value: '1280x720', name: '1280x720 (Landscape)' },
        ],
        default: '720x1280',
        displayOptions: showWhen('textToVideo', ['sora-2-t2v', 'sora-2-pro-t2v', 'sora-2-std-t2v', 'sora-2-storyboard']),
      },

      // wan2.1/wan2.2 t2v
      {
        displayName: 'Prompt Optimizer',
        name: 'prompt_optimizer',
        type: 'boolean',
        default: true,
        description: 'Whether to use prompt optimization',
        displayOptions: showWhen('textToVideo', ['wan2.1-t2v', 'wan2.2-t2v']),
      },

      // ══════════════════════════════════════════════════════════════════════
      // IMAGE TO VIDEO PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      {
        displayName: 'Prompt',
        name: 'i2v_prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        required: true,
        description: 'Text description to guide video generation',
        displayOptions: {
          show: {
            category: ['imageToVideo'],
          },
        },
      },

      {
        displayName: 'Image URL',
        name: 'i2v_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the input image',
        displayOptions: showWhen('imageToVideo', I2V_BASIC_MODELS),
      },

      // images_list for I2V models that accept multiple images
      {
        displayName: 'Image URL(s)',
        name: 'i2v_images_list',
        type: 'string',
        default: '',
        required: true,
        description: 'URL(s) of input images, comma-separated',
        displayOptions: showWhen('imageToVideo', I2V_LIST_MODELS),
      },

      {
        displayName: 'Aspect Ratio',
        name: 'i2v_aspect_ratio',
        type: 'options',
        options: [
          { value: '16:9', name: '16:9 (Landscape)' },
          { value: '9:16', name: '9:16 (Portrait)' },
          { value: '1:1', name: '1:1 (Square)' },
          { value: '4:3', name: '4:3' },
          { value: '3:4', name: '3:4' },
        ],
        default: '16:9',
        description: 'Aspect ratio of the output video',
        displayOptions: showWhen('imageToVideo', I2V_BASIC_MODELS),
      },

      {
        displayName: 'Resolution',
        name: 'i2v_resolution',
        type: 'options',
        options: [
          { value: '480p', name: '480p' },
          { value: '720p', name: '720p' },
          { value: '1080p', name: '1080p' },
        ],
        default: '720p',
        description: 'Video resolution',
        displayOptions: showWhen('imageToVideo', [
          'runway-i2v', 'runway-act-two-i2v',
          'seedance-pro-i2v', 'seedance-pro-i2v-fast',
          'seedance-lite-i2v', 'seedance-v1.5-pro-i2v', 'seedance-v1.5-pro-i2v-fast',
          'kling-v3-pro-i2v', 'kling-v3-std-i2v',
        ]),
      },

      {
        displayName: 'Duration (seconds)',
        name: 'i2v_duration',
        type: 'number',
        default: 5,
        description: 'Video duration in seconds',
        displayOptions: showWhen('imageToVideo', [
          'runway-i2v', 'runway-act-two-i2v',
          'seedance-pro-i2v', 'seedance-pro-i2v-fast',
          'seedance-lite-i2v', 'seedance-v1.5-pro-i2v', 'seedance-v1.5-pro-i2v-fast',
          'kling-v3-pro-i2v', 'kling-v3-std-i2v',
        ]),
      },

      // ── Seedance 2.0 Omni Reference ──────────────────────────────────────
      {
        displayName: 'Aspect Ratio',
        name: 'omni_aspect_ratio',
        type: 'options',
        options: [
          { value: '16:9', name: '16:9 (Landscape)' },
          { value: '9:16', name: '9:16 (Portrait)' },
          { value: '1:1', name: '1:1 (Square)' },
          { value: '4:3', name: '4:3' },
          { value: '3:4', name: '3:4' },
        ],
        default: '16:9',
        displayOptions: showWhen('imageToVideo', ['seedance-2.0-omni-ref']),
      },
      {
        displayName: 'Duration (seconds)',
        name: 'omni_duration',
        type: 'number',
        default: 5,
        description: 'Video duration in seconds',
        displayOptions: showWhen('imageToVideo', ['seedance-2.0-omni-ref']),
      },
      {
        displayName: 'Image URL(s)',
        name: 'omni_images_list',
        type: 'string',
        default: '',
        description: 'Optional image reference URLs, comma-separated',
        displayOptions: showWhen('imageToVideo', ['seedance-2.0-omni-ref']),
      },
      {
        displayName: 'Video File URL(s)',
        name: 'omni_video_files',
        type: 'string',
        default: '',
        description: 'Optional video reference URLs, comma-separated (minimum 4 s each)',
        displayOptions: showWhen('imageToVideo', ['seedance-2.0-omni-ref']),
      },
      {
        displayName: 'Audio File URL(s)',
        name: 'omni_audio_files',
        type: 'string',
        default: '',
        description: 'Optional audio reference URLs, comma-separated',
        displayOptions: showWhen('imageToVideo', ['seedance-2.0-omni-ref']),
      },

      // ══════════════════════════════════════════════════════════════════════
      // IMAGE ENHANCE PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      {
        displayName: 'Image URL',
        name: 'enhance_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the image to enhance',
        displayOptions: showWhen('imageEnhance', [
          'upscale', 'bg-remove', 'skin-enhance', 'colorize',
          'ghibli', 'image-extend',
        ]),
      },

      // face-swap-image needs target + swap image
      {
        displayName: 'Target Image URL',
        name: 'faceswap_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the image where the face will be swapped',
        displayOptions: showWhen('imageEnhance', ['face-swap-image']),
      },
      {
        displayName: 'Face Image URL (Source)',
        name: 'faceswap_swap_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the image with the source face',
        displayOptions: showWhen('imageEnhance', ['face-swap-image']),
      },

      // object-erase needs image + mask
      {
        displayName: 'Image URL',
        name: 'erase_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the image to process',
        displayOptions: showWhen('imageEnhance', ['object-erase']),
      },
      {
        displayName: 'Mask Image URL',
        name: 'erase_mask_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the mask image indicating the area to erase',
        displayOptions: showWhen('imageEnhance', ['object-erase']),
      },

      // product-shot needs scene_description + image
      {
        displayName: 'Product Image URL',
        name: 'product_image_url',
        type: 'string',
        default: '',
        required: true,
        displayOptions: showWhen('imageEnhance', ['product-shot']),
      },
      {
        displayName: 'Scene Description',
        name: 'scene_description',
        type: 'string',
        typeOptions: { rows: 2 },
        default: '',
        required: true,
        description: 'Describe the scene for the product shot',
        displayOptions: showWhen('imageEnhance', ['product-shot']),
      },

      // anime-generator needs prompt + dimensions
      {
        displayName: 'Prompt',
        name: 'anime_prompt',
        type: 'string',
        typeOptions: { rows: 3 },
        default: '',
        required: true,
        displayOptions: showWhen('imageEnhance', ['anime']),
      },
      {
        displayName: 'Width',
        name: 'anime_width',
        type: 'number',
        default: 1024,
        displayOptions: showWhen('imageEnhance', ['anime']),
      },
      {
        displayName: 'Height',
        name: 'anime_height',
        type: 'number',
        default: 1024,
        displayOptions: showWhen('imageEnhance', ['anime']),
      },

      // ── Seedance 2 Character ─────────────────────────────────────────────
      {
        displayName: 'Reference Image URL(s)',
        name: 'char_images_list',
        type: 'string',
        default: '',
        required: true,
        description: 'URLs of reference photos of the person, comma-separated (1–5 images)',
        displayOptions: showWhen('imageEnhance', ['seedance-2-character']),
      },
      {
        displayName: 'Outfit Description',
        name: 'char_outfit_description',
        type: 'string',
        typeOptions: { rows: 3 },
        default: '',
        required: true,
        description: 'Describe the desired outfit or style for the fictional character',
        displayOptions: showWhen('imageEnhance', ['seedance-2-character']),
      },
      {
        displayName: 'Character Name (optional)',
        name: 'char_character_name',
        type: 'string',
        default: '',
        description: 'Optional display name for the character',
        displayOptions: showWhen('imageEnhance', ['seedance-2-character']),
      },

      // ══════════════════════════════════════════════════════════════════════
      // IMAGE / TEXT TO 3D PARAMETERS
      // ══════════════════════════════════════════════════════════════════════
      {
        displayName: 'Prompt',
        name: 'threeD_prompt',
        type: 'string',
        typeOptions: { rows: 3 },
        default: '',
        description: 'Text description (required for text-to-3D, optional for image-to-3D)',
        displayOptions: { show: { category: ['imageTo3D'] } },
      },
      {
        displayName: 'Image URL(s)',
        name: 'threeD_images_list',
        type: 'string',
        default: '',
        description: 'Image URL(s), comma-separated. Required for image-to-3D / multi-image variants.',
        displayOptions: { show: { category: ['imageTo3D'] } },
      },

      // ══════════════════════════════════════════════════════════════════════
      // VIDEO EDIT PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      // wan-effects
      {
        displayName: 'Prompt',
        name: 'wan_prompt',
        type: 'string',
        typeOptions: { rows: 3 },
        default: '',
        required: true,
        description: 'Effect description prompt',
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },
      {
        displayName: 'Image URL',
        name: 'wan_image_url',
        type: 'string',
        default: '',
        required: true,
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },
      {
        displayName: 'Effect Name',
        name: 'wan_effect_name',
        type: 'string',
        default: '',
        required: true,
        description: 'Name of the WAN effect to apply',
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },
      {
        displayName: 'Aspect Ratio',
        name: 'wan_aspect_ratio',
        type: 'options',
        options: [
          { value: '16:9', name: '16:9' },
          { value: '9:16', name: '9:16' },
          { value: '1:1', name: '1:1' },
        ],
        default: '16:9',
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },
      {
        displayName: 'Quality',
        name: 'wan_quality',
        type: 'options',
        options: [
          { value: 'medium', name: 'Medium' },
          { value: 'high', name: 'High' },
        ],
        default: 'medium',
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },
      {
        displayName: 'Resolution',
        name: 'wan_resolution',
        type: 'options',
        options: [
          { value: '480p', name: '480p' },
          { value: '720p', name: '720p' },
        ],
        default: '480p',
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },
      {
        displayName: 'Duration (seconds)',
        name: 'wan_duration',
        type: 'options',
        options: [
          { value: 5, name: '5s' },
          { value: 10, name: '10s' },
        ],
        default: 5,
        displayOptions: showWhen('videoEdit', ['wan-effects']),
      },

      // face-swap-video
      {
        displayName: 'Face Image URL',
        name: 'vfaceswap_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the source face image',
        displayOptions: showWhen('videoEdit', ['face-swap-video']),
      },
      {
        displayName: 'Video URL',
        name: 'vfaceswap_video_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the target video',
        displayOptions: showWhen('videoEdit', ['face-swap-video']),
      },
      {
        displayName: 'Target Gender',
        name: 'vfaceswap_target_gender',
        type: 'options',
        options: [
          { value: 'All', name: 'All' },
          { value: 'Female', name: 'Female' },
          { value: 'Male', name: 'Male' },
        ],
        default: 'All',
        displayOptions: showWhen('videoEdit', ['face-swap-video']),
      },

      // dress-change
      {
        displayName: 'Model Image URL',
        name: 'dress_model_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the person image',
        displayOptions: showWhen('videoEdit', ['dress-change']),
      },
      {
        displayName: 'Garment Image URL',
        name: 'dress_garment_image_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the clothing/garment image',
        displayOptions: showWhen('videoEdit', ['dress-change']),
      },

      // ai-clipping
      {
        displayName: 'Video URL',
        name: 'clip_video_url',
        type: 'string',
        default: '',
        required: true,
        displayOptions: showWhen('videoEdit', ['ai-clipping']),
      },
      {
        displayName: 'Number of Highlights',
        name: 'clip_num_highlights',
        type: 'number',
        default: 3,
        displayOptions: showWhen('videoEdit', ['ai-clipping']),
      },
      {
        displayName: 'Output Aspect Ratio',
        name: 'clip_aspect_ratio',
        type: 'options',
        options: [
          { value: '9:16', name: '9:16' },
          { value: '1:1', name: '1:1' },
          { value: '4:5', name: '4:5' },
        ],
        default: '9:16',
        displayOptions: showWhen('videoEdit', ['ai-clipping']),
      },

      // lipsync
      {
        displayName: 'Video URL',
        name: 'lipsync_video_url',
        type: 'string',
        default: '',
        required: true,
        displayOptions: showWhen('videoEdit', [
          'lipsync', 'lipsync-latentsync', 'lipsync-creatify', 'lipsync-veed',
          'lipsync-ltx-2', 'lipsync-ltx-2.3', 'lipsync-kling-v1', 'lipsync-kling-v2',
          'lipsync-wan2.2', 'omnihuman-2-0',
        ]),
      },
      {
        displayName: 'Audio URL',
        name: 'lipsync_audio_url',
        type: 'string',
        default: '',
        required: true,
        displayOptions: showWhen('videoEdit', [
          'lipsync', 'lipsync-latentsync', 'lipsync-creatify', 'lipsync-veed',
          'lipsync-ltx-2', 'lipsync-ltx-2.3', 'lipsync-kling-v1', 'lipsync-kling-v2',
          'lipsync-wan2.2', 'omnihuman-2-0',
        ]),
      },

      // ══════════════════════════════════════════════════════════════════════
      // AUDIO PARAMETERS
      // ══════════════════════════════════════════════════════════════════════

      // suno-create
      {
        displayName: 'Style',
        name: 'suno_style',
        type: 'string',
        default: '',
        required: true,
        description: 'Musical style or genre (e.g. "upbeat pop", "acoustic guitar")',
        displayOptions: showWhen('audio', ['suno-create']),
      },
      {
        displayName: 'Lyrics Prompt',
        name: 'suno_prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        description: 'Lyrics or prompt for the song (leave empty for instrumental)',
        displayOptions: showWhen('audio', ['suno-create']),
      },
      {
        displayName: 'Suno Model Version',
        name: 'suno_model',
        type: 'options',
        options: [
          { value: 'V5', name: 'V5 (Latest)' },
          { value: 'V4_5PLUS', name: 'V4.5+' },
          { value: 'V4_5', name: 'V4.5' },
          { value: 'V4', name: 'V4' },
          { value: 'V3_5', name: 'V3.5' },
        ],
        default: 'V5',
        displayOptions: showWhen('audio', ['suno-create']),
      },
      {
        displayName: 'Instrumental',
        name: 'suno_instrumental',
        type: 'boolean',
        default: true,
        description: 'Whether to generate instrumental music (no vocals)',
        displayOptions: showWhen('audio', ['suno-create']),
      },

      // suno-remix / suno-extend
      {
        displayName: 'Track ID',
        name: 'suno_track_id',
        type: 'string',
        default: '',
        required: true,
        description: 'Suno track ID to remix or extend',
        displayOptions: showWhen('audio', ['suno-remix', 'suno-extend']),
      },
      {
        displayName: 'Style',
        name: 'suno_remix_style',
        type: 'string',
        default: '',
        description: 'New style for the remix',
        displayOptions: showWhen('audio', ['suno-remix']),
      },

      // mmaudio-t2a
      {
        displayName: 'Prompt',
        name: 'audio_prompt',
        type: 'string',
        typeOptions: { rows: 3 },
        default: '',
        required: true,
        description: 'Text description of the audio to generate (or the text to speak for text-to-speech models, or the music description for Lyria)',
        displayOptions: showWhen('audio', ['mmaudio-t2a', 'mmaudio-v2v', 'elevenlabs-v4', 'fish-s2-1-pro', 'lyria-3-pro', 'lyria-3', 'lyria-2', 'suno-speech', 'gemini-3-8-flash-tts', 'gemini-3-8-flash-lite-tts', 'gemini-3-1-flash-tts', 'gemini-2-5-pro-tts', 'elevenlabs-v4-turbo', 'elevenlabs-tts-turbo-2-5', 'elevenlabs-dialogue-v3', 'minimax-music-3.0', 'suno-voice-clone']),
      },
      {
        displayName: 'Duration (seconds)',
        name: 'audio_duration',
        type: 'number',
        default: 8,
        description: 'Duration of audio in seconds (1-30)',
        displayOptions: showWhen('audio', ['mmaudio-t2a', 'mmaudio-v2v']),
      },
      {
        displayName: 'Voice',
        name: 'audio_voice_eleven',
        type: 'options',
        options: [
          { value: 'voice_daniel', name: 'Daniel' },
          { value: 'voice_liam', name: 'Liam' },
        ],
        default: 'voice_daniel',
        description: 'Voice to use for the narration',
        displayOptions: showWhen('audio', ['elevenlabs-v4']),
      },
      {
        displayName: 'Voice',
        name: 'audio_voice_fish',
        type: 'options',
        options: [{ value: 'voice_fish_narrator', name: 'Narrator' }],
        default: 'voice_fish_narrator',
        description: 'Voice to use for the narration',
        displayOptions: showWhen('audio', ['fish-s2-1-pro']),
      },
      {
        displayName: 'Video URL',
        name: 'audio_video_url',
        type: 'string',
        default: '',
        required: true,
        description: 'URL of the video to generate audio for',
        displayOptions: showWhen('audio', ['mmaudio-v2v']),
      },

      // ══════════════════════════════════════════════════════════════════════
      // POLLING OPTIONS
      // ══════════════════════════════════════════════════════════════════════

      {
        displayName: 'Options',
        name: 'options',
        type: 'collection',
        placeholder: 'Add Option',
        default: {},
        options: [
          {
            displayName: 'Max Wait Time (seconds)',
            name: 'maxWaitSeconds',
            type: 'number',
            default: 600,
            description: 'Maximum time in seconds to wait for the task to complete',
          },
          {
            displayName: 'Poll Interval (seconds)',
            name: 'pollIntervalSeconds',
            type: 'number',
            default: 3,
            description: 'How often to poll for results',
          },
          {
            displayName: 'Return Request ID Only',
            name: 'returnRequestIdOnly',
            type: 'boolean',
            default: false,
            description: 'Whether to return the request_id immediately without waiting for completion',
          },
        ],
      },
    ],
  };

  methods = {
    loadOptions: {
      async getModelsForCategory(
        this: ILoadOptionsFunctions,
      ): Promise<INodePropertyOptions[]> {
        const category = this.getCurrentNodeParameter('category') as string;
        const models = MODEL_REGISTRY[category] ?? [];
        return models.map((m) => ({
          value: m.value,
          name: m.name,
          description: m.description,
        }));
      },
    },
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const credentials = await this.getCredentials('muapiApi');
    const apiKey = credentials.apiKey as string;
    const returnData: INodeExecutionData[] = [];

    for (let i = 0; i < items.length; i++) {
      const category = this.getNodeParameter('category', i) as string;
      const model = this.getNodeParameter('model', i) as string;
      const options = this.getNodeParameter('options', i) as {
        maxWaitSeconds?: number;
        pollIntervalSeconds?: number;
        returnRequestIdOnly?: boolean;
      };

      const maxWaitMs = (options.maxWaitSeconds ?? 600) * 1000;
      const pollIntervalMs = (options.pollIntervalSeconds ?? 3) * 1000;
      const returnRequestIdOnly = options.returnRequestIdOnly ?? false;

      // Find model definition
      const modelDef = (MODEL_REGISTRY[category] ?? []).find((m) => m.value === model);
      if (!modelDef) {
        throw new NodeOperationError(
          this.getNode(),
          `Unknown model "${model}" for category "${category}"`,
          { itemIndex: i },
        );
      }

      // Build request payload
      const payload = buildPayload(this, category, model, i);

      try {
        const submitResponse = await submitTask(modelDef.endpoint, payload, apiKey);

        if (!submitResponse.request_id) {
          throw new NodeOperationError(
            this.getNode(),
            'API did not return a request_id',
            { itemIndex: i },
          );
        }

        if (returnRequestIdOnly) {
          returnData.push({
            json: {
              request_id: submitResponse.request_id,
              status: 'submitted',
              model,
              category,
              endpoint: modelDef.endpoint,
            },
          });
          continue;
        }

        // Poll until complete
        const result = await pollForResult(submitResponse.request_id, apiKey, {
          maxWaitMs,
          pollIntervalMs,
        });

        returnData.push({
          json: {
            ...result,
            model,
            category,
            endpoint: modelDef.endpoint,
          },
        });
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({
            json: {
              error: (error as Error).message,
              model,
              category,
              endpoint: modelDef.endpoint,
            },
            pairedItem: i,
          });
        } else {
          throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
        }
      }
    }

    return [returnData];
  }
}
