const { OfflineTts, OfflineRecognizer, Vad } = require("sherpa-onnx-node")
const hd = process.argv[2] === "hd"
const k = hd ? "kokoro-multi-lang-v1_0/" : "kokoro-int8-multi-lang-v1_0/",
  w = "sherpa-onnx-whisper-tiny/tiny-"
const speech = process.argv[1] === "speech"
const tts =
  speech &&
  new OfflineTts({
    model: {
      kokoro: {
        model: k + (hd ? "model.onnx" : "model.int8.onnx"),
        voices: k + "voices.bin",
        tokens: k + "tokens.txt",
        dataDir: k + "espeak-ng-data",
        lang: "pt-br",
      },
      numThreads: 3,
      provider: "cpu",
    },
  })
const asr =
  !speech &&
  new OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: w + "encoder.int8.onnx",
        decoder: w + "decoder.int8.onnx",
        language: "pt",
        task: "transcribe",
      },
      tokens: w + "tokens.txt",
      numThreads: 3,
      provider: "cpu",
    },
  })
const vad =
  !speech &&
  new Vad(
    {
      sileroVad: {
        model: "silero_vad.onnx",
        threshold: 0.55,
        minSilenceDuration: 0.72,
        minSpeechDuration: 0.19,
        maxSpeechDuration: 38,
        windowSize: 512,
      },
      sampleRate: 16000,
      numThreads: 1,
    },
    50,
  )
function run({ command, samples, voice, text }) {
  if (command === "check") return true
  if (command === "reset") {
    vad.reset()
    return true
  }
  if (command === "detect") {
    vad.acceptWaveform(samples)
    if (vad.isEmpty()) return { talking: vad.isDetected() }
    const segment = vad.front(false).samples
    vad.pop()
    return { talking: true, segment }
  }
  if (command === "transcribe") {
    vad.reset()
    const stream = asr.createStream()
    stream.acceptWaveform({ samples, sampleRate: 16000 })
    asr.decode(stream)
    return asr.getResult(stream).text.trim()
  }
  if (command === "speak") {
    const audio = tts.generate({ text, sid: voice === "alex" ? 43 : voice === "santa" ? 44 : 42, speed: 1 })
    if (!audio.samples.length) throw Error("O Kokoro não conseguiu ler esse trecho.")
    return { samples: new Float32Array(audio.samples), sampleRate: audio.sampleRate }
  }
  throw Error("Comando de voz desconhecido.")
}
process.on("message", (msg) => {
  try {
    if (typeof msg.samples === "string") {
      const bytes = Buffer.from(msg.samples, "base64")
      msg.samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
    }
    const result = run(msg)
    for (const field of ["samples", "segment"]) {
      const pcm = result[field]
      if (pcm instanceof Float32Array)
        result[field] = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64")
    }
    process.send({ id: msg.id, result })
  } catch (error) {
    process.send({ id: msg.id, error: String(error) })
  }
})
process.on("disconnect", () => process.exit(0))
