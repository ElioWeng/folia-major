// worker/lyric-proxy.ts

/**
 * Cloudflare Worker API Proxy handler.
 * Proxies requests to known lyric provider domains to bypass CORS.
 *
 * It also hosts the trial-audio relay (`?audioUrl=<encoded audio URL>`): a trial clip
 * plays through this function instead of straight from the audio CDN, for the same
 * reason the cover proxy exists — some clients cannot reach the CDN directly — and
 * because the CDN's Content-Type for a trial flips between audio/mpeg and
 * application/octet-stream, which some browsers refuse to play as audio. The relay
 * always answers audio/mpeg, forwards Range, and only serves short clips from the
 * trial-audio CDNs (music.126.net and cdnt-preview.dzcdn.net), never whole tracks. Same rules as the Vercel relay
 * (api-ts/lyric-proxy.ts): 8 s to the first byte and 8 s between chunks, 2 MB cap,
 * no redirect following, a 206 must carry Content-Range, success answers no-store.
 */

const AUDIO_PROXY_TIMEOUT_MS = 8000;
const MAX_AUDIO_PROXY_BYTES = 2 * 1024 * 1024;

const isAllowedAudioHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    return host === 'music.126.net' || host.endsWith('.music.126.net')
        || host === 'cdnt-preview.dzcdn.net';
};

/** One trial clip through the relay: the Vercel relay's audio branch, in Worker shape. */
async function handleTrialAudio(request: Request, corsHeaders: Record<string, string>): Promise<Response> {
    const audioError = (status: number, code: string, message: string): Response => new Response(
        JSON.stringify({ error: code, message }),
        { status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
    );
    if (request.method !== 'GET') {
        return audioError(405, 'method_not_allowed', 'Only GET is supported');
    }
    const url = new URL(request.url);
    const targetParam = url.searchParams.get('audioUrl')?.trim() || '';
    if (!targetParam) {
        return audioError(400, 'invalid_request', 'An audio url is required');
    }
    let target: URL;
    try {
        target = new URL(targetParam);
    } catch {
        return audioError(400, 'invalid_request', 'The audio url is not a valid URL');
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        return audioError(400, 'invalid_request', 'Only http and https audio urls are supported');
    }
    if (!isAllowedAudioHost(target.hostname)) {
        return audioError(403, 'forbidden_host', 'This audio host is not allowed');
    }
    if (!target.pathname.toLowerCase().endsWith('.mp3')) {
        return audioError(400, 'invalid_request', 'Only mp3 audio urls are supported');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUDIO_PROXY_TIMEOUT_MS);
    try {
        const range = request.headers.get('range') ?? undefined;
        const response = await fetch(target.toString(), {
            signal: controller.signal,
            // Never follow a redirect off the allowlisted host: a trial address
            // that 302s elsewhere is not the audio asked for.
            redirect: 'manual',
            ...(range ? { headers: { Range: range } } : {}),
        });
        if (!response.ok) {
            return audioError(502, 'upstream_failed', 'The audio host did not return audio');
        }
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const isAudioMpeg = contentType === 'audio/mpeg' || contentType.startsWith('audio/mpeg;');
        const isOctetStream = contentType === 'application/octet-stream' || contentType.startsWith('application/octet-stream;');
        if (!isAudioMpeg && !isOctetStream) {
            return audioError(502, 'upstream_not_audio', 'The audio host did not return audio');
        }
        const contentRange = response.headers.get('content-range');
        if (response.status === 206 && !contentRange) {
            return audioError(502, 'upstream_failed', 'The audio host did not return a range');
        }
        // A 206 slice reports its total in Content-Range; a 200 answer in Content-Length.
        const totalMatch = contentRange?.match(/\/(\d+)\s*$/);
        const total = totalMatch ? Number(totalMatch[1]) : Number(response.headers.get('content-length') ?? NaN);
        if (Number.isFinite(total) && total > MAX_AUDIO_PROXY_BYTES) {
            return audioError(502, 'upstream_too_large', 'The audio answer is larger than a trial clip');
        }
        // The clip streams through instead of being downloaded whole first: the
        // first byte reaches the client as soon as the upstream answers, and the
        // rest follows chunk by chunk — a client on a slow link starts buffering
        // in about a second instead of waiting for the whole clip with zero
        // bytes, which the player's stall watchdog reads as a dead address.
        // The header pre-check above only catches an upstream that tells the
        // truth about its size, so the cap is enforced again mid-stream; and
        // the stall guard below is the per-chunk wait the Vercel relay enforces
        // too — without it a stream that goes quiet after the first byte would
        // hang forever, and the client would only hear about it from its own
        // stall watchdog, which is the symptom this relay exists to fix.
        clearTimeout(timer);
        const upstreamLength = response.headers.get('content-length');
        const headers: Record<string, string> = {
            ...corsHeaders,
            'Content-Type': 'audio/mpeg',
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
        };
        if (upstreamLength) headers['Content-Length'] = upstreamLength;
        if (contentRange) headers['Content-Range'] = contentRange;
        if (!response.body) {
            return audioError(502, 'upstream_failed', 'The audio host did not return audio');
        }
        let streamedBytes = 0;
        let stallTimer: ReturnType<typeof setTimeout> | undefined;
        let stallController: TransformStreamDefaultController<Uint8Array> | null = null;
        const armStallTimer = () => {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(() => stallController?.error(new Error('upstream_timeout')), AUDIO_PROXY_TIMEOUT_MS);
        };
        const capped = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            start(controller) {
                stallController = controller;
                armStallTimer();
            },
            transform(chunk, controller) {
                clearTimeout(stallTimer);
                streamedBytes += chunk.byteLength;
                if (streamedBytes > MAX_AUDIO_PROXY_BYTES) {
                    clearTimeout(stallTimer);
                    controller.error(new Error('The audio answer is larger than a trial clip'));
                    return;
                }
                controller.enqueue(chunk);
                armStallTimer();
            },
            flush() {
                clearTimeout(stallTimer);
            },
        }));
        return new Response(capped, { status: response.status, headers });
    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
            return audioError(504, 'upstream_timeout', 'The audio host did not answer in time');
        }
        return audioError(502, 'upstream_failed', 'The audio host did not answer');
    } finally {
        clearTimeout(timer);
    }
}

export async function handleLyricProxy(request: Request): Promise<Response> {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,OPTIONS,PATCH,DELETE,POST,PUT',
    'Access-Control-Allow-Headers': [
      'X-CSRF-Token',
      'X-Requested-With',
      'Accept',
      'Accept-Version',
      'Content-Length',
      'Content-MD5',
      'Content-Type',
      'Date',
      'X-Api-Version',
      'KG-Rec',
      'KG-RC',
      'KG-CLIENTTIMEMS',
      'mid',
      'x-router',
    ].join(', '),
  };
  const ignoredForwardHeaders = ['host', 'connection', 'content-length', 'origin', 'referer'];
  const isAllowedLyricProxyHost = (hostname: string): boolean =>
    hostname === 'qq.com' || hostname.endsWith('.qq.com') ||
    hostname === 'kugou.com' || hostname.endsWith('.kugou.com');

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const url = new URL(request.url);
  // Audio branch: a request carrying ?audioUrl= (even empty — that is the audio
  // branch's 400, not the lyric branch's) never falls through to the lyric branch.
  if (url.searchParams.has('audioUrl')) {
    return handleTrialAudio(request, corsHeaders);
  }
  const targetUrlStr = url.searchParams.get('url');

  if (!targetUrlStr) {
    return new Response(JSON.stringify({ error: 'Missing url parameter' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const targetUrl = new URL(targetUrlStr);
    const hostname = targetUrl.hostname;

    // Security check: only allow proxying to known lyric provider domains
    const isAllowed = isAllowedLyricProxyHost(hostname);

    if (!isAllowed) {
      return new Response(JSON.stringify({ error: 'Forbidden: Domain not allowed' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Filter headers to forward
    const headers = new Headers();
    request.headers.forEach((value, key) => {
      if (!ignoredForwardHeaders.includes(key.toLowerCase())) {
        headers.set(key, value);
      }
    });

    const hasBody = ['POST', 'PUT', 'PATCH'].includes(request.method);
    const fetchOptions: RequestInit = {
      method: request.method,
      headers,
    };

    if (hasBody) {
      fetchOptions.body = await request.clone().arrayBuffer();
    }

    const response = await fetch(targetUrl.toString(), fetchOptions);

    const responseHeaders = new Headers(response.headers);
    
    // Add CORS headers to the response
    Object.entries(corsHeaders).forEach(([key, val]) => {
      responseHeaders.set(key, val);
    });

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error('Cloudflare Worker Proxy request failed:', error);
    return new Response(JSON.stringify({ error: 'Proxy request failed', details: String(error) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}
