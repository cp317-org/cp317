# Sprint 3 video provider selection

**AI-2.1 · Ready for review · November 26, 2026**

**Recommended for the course demo: JSON2Video v2.** A short storyboard from a study note can supply the on-screen text, diagram steps and narration. JSON2Video converts those scenes into an MP4 with a single API submission. Its built-in speech and animation cover both narrated slides and simple motion explainers while keeping rendering dependencies out of the app. [Create a movie](https://json2video.com/docs/v2/reference/api-endpoints/movies-create) · [Narration](https://json2video.com/docs/v2/reference/json-syntax/element/voice) · [Animation components](https://json2video.com/docs/v2/reference/components)

## What the free options cover

| Option | Free allowance | Fit for CP317 |
| --- | --- | --- |
| JSON2Video | 600 signup credits, issued once. Educational use is allowed. Free videos are watermarked and capped at 60 seconds each. | At one credit per output second with the included voice, the allowance covers about twenty 30-second clips. Enough for a small demo. [Plans](https://json2video.com/docs/v2/reference/credits/plans) · [Credit consumption](https://json2video.com/docs/v2/reference/credits/credit-consumption) |
| Zvid | 1,200 credits per month, up to five minutes per video, watermark-free. | Better for repeat class use if we can supply narration as an audio file. That adds a voice-generation step before rendering. [Pricing](https://zvid.io/pricing) · [Voiceover support](https://zvid.io/alternatives/json2video) |
| HyperFrames, self-hosted | Apache-licensed local rendering and local Kokoro narration have no provider fee per render. | Suitable if we want to keep rendering on our own infrastructure. We would need to package Chrome, FFmpeg and the voice model, and supply compute for each render. [Renderer](https://github.com/heygen-com/hyperframes) · [Narration](https://github.com/heygen-com/hyperframes/blob/main/skills/media-use/audio/references/tts.md) |

## A sample to review

This six-second scene uses a synthetic science note. The label fades in while the voice explains the arrow. It is a sample request body for the next integration task. [Text animation](https://json2video.com/docs/v2/reference/text-styles/002) · [Movie JSON schema](https://json2video.com/docs/v2/movie-schema.json)

```json
{
  "resolution": "hd",
  "scenes": [
    {
      "duration": 6,
      "elements": [
        { "type": "text", "style": "002", "text": "Liquid water → Water vapor", "duration": 6 },
        { "type": "voice", "model": "azure", "text": "During evaporation, liquid water becomes water vapor." }
      ]
    }
  ]
}
```

## Review the local workflow

Run `npm run dev` and open [the account video workspace](http://localhost:5173/#videos). Sign in and create a saved note. Open **Videos** in the library, select the note and a format, then choose **Generate video**. The detail page shows a snapshot of the note's headings and text. Refresh its link while the job is queued or rendering. When the player appears, play or seek the sample and open its transcript. Name and save the draft, rename it, and use the favorites filter to find it again.

Local Compose starts the Django `video-worker` alongside the web backend. PostgreSQL stores jobs, owner relationships and library changes. The worker advances queued jobs independently of the browser. The app reuses the request ID when a submission's response is lost. Playback checks ownership and supports byte ranges for seeking. Both preview formats serve the same six-second evaporation clip. The production configuration defaults generation to off.

## Enable a hosted render after approval

In the repository-root private `.env`, set `VIDEO_RENDERER=json2video` and supply `JSON2VIDEO_API_KEY`. Restart the local Compose stack so both Django processes read those settings. Generate from a short synthetic note to check the first live result. A job records the renderer selected at creation, so the local sample and the hosted result can coexist in the same library.

The worker sends up to four short storyboard scenes with built-in narration. It submits once and saves the provider project ID. Status checks can retry against that ID. If the submission acknowledgement is lost, the job reports the uncertainty so someone can check the provider's render history before starting another. [Create endpoint](https://json2video.com/docs/v2/reference/api-endpoints/movies-create) · [Status endpoint](https://json2video.com/docs/v2/reference/api-endpoints/movies-status)

The worker downloads the finished MP4, verifies its container and publishes a private copy. Django checks the viewer's note ownership before serving it. The local stack shares the backend media directory between processes. A production rollout needs a running video worker and persistent, backed-up storage shared with Django at `VIDEO_OUTPUT_ROOT`. The provider's public retrieval URL expires after seven days. [File retention](https://json2video.com/docs/v2/reference/file-retention) · [Provider terms](https://json2video.com/legal/terms-of-use.html)

**Verification.** Both application payloads passed the published Movie JSON schema. Local tests used simulated provider responses for submission, status and retrieval. The browser review exercised creation, refresh during processing, H.264/AAC playback and seeking, saved-library actions and mobile navigation. A previous unauthenticated provider request returned HTTP 401. Actual provider output, latency and credit use still need an approved key.
