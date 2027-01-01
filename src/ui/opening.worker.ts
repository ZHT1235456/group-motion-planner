import { animate, type Control, type Start } from './opening-loop'

let play: ReturnType<typeof animate> | undefined
self.onmessage = ({ data }: MessageEvent<Start | Control>) => {
  if (data.type === 'start') {
    play = animate(data.canvas, data.view, (cue) => self.postMessage(cue))
  } else {
    play?.(data)
  }
}
