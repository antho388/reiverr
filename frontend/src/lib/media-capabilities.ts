import { isTizen } from './utils/browser-detection';

/**
 * What this device plays, as the server's playback decision reads it: the
 * video and audio codecs and the containers its media element accepts. What
 * it cannot play the server converts, as HLS.
 */
export interface MediaCapabilities {
	video: string[];
	audio: string[];
	containers: string[];
}

const VIDEO_TYPES: Record<string, string[]> = {
	h264: ['video/mp4; codecs="avc1.640028"'],
	hevc: ['video/mp4; codecs="hvc1.1.6.L120.90"', 'video/mp4; codecs="hev1.1.6.L120.90"'],
	hevc10: ['video/mp4; codecs="hvc1.2.4.L120.90"', 'video/mp4; codecs="hev1.2.4.L120.90"'],
	vp9: ['video/webm; codecs="vp9"'],
	av1: ['video/mp4; codecs="av01.0.08M.08"']
};

const AUDIO_TYPES: Record<string, string[]> = {
	aac: ['audio/mp4; codecs="mp4a.40.2"'],
	mp3: ['audio/mpeg'],
	ac3: ['audio/mp4; codecs="ac-3"'],
	eac3: ['audio/mp4; codecs="ec-3"'],
	opus: ['audio/webm; codecs="opus"'],
	vorbis: ['audio/webm; codecs="vorbis"'],
	flac: ['audio/flac', 'audio/mp4; codecs="flac"']
};

let detected: MediaCapabilities | undefined;

function plays(element: HTMLVideoElement, types: string[]): boolean {
	return types.some((type) => {
		const mediaSource = (window as { MediaSource?: { isTypeSupported(type: string): boolean } })
			.MediaSource;
		return (
			element.canPlayType(type) === 'probably' ||
			element.canPlayType(type) === 'maybe' ||
			!!mediaSource?.isTypeSupported(type)
		);
	});
}

export function getMediaCapabilities(): MediaCapabilities {
	if (detected) return detected;

	const element = document.createElement('video');
	const supported = (table: Record<string, string[]>) =>
		Object.keys(table).filter((codec) => plays(element, table[codec] ?? []));
	const video = supported(VIDEO_TYPES);
	// Tizen plays Dolby audio from its own decoder, which canPlayType does not always tell
	const audio = supported(AUDIO_TYPES);
	if (isTizen()) audio.push(...['ac3', 'eac3'].filter((codec) => !audio.includes(codec)));

	// Chromium plays Matroska as it plays WebM, and Tizen and Android TV are Chromium
	const containers = ['mp4'];
	if (element.canPlayType('video/webm')) containers.push('webm', 'mkv');
	else if (element.canPlayType('video/x-matroska')) containers.push('mkv');

	detected = { video, audio, containers };
	return detected;
}
