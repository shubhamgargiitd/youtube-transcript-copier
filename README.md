# YouTube Transcript Copier

Copy, search and download captions from YouTube videos in desktop Chrome. No terminal, Node.js or build step is needed to install it.

**[Download Transcript-Copier.zip](https://github.com/shubhamgargiitd/youtube-transcript-copier/releases/latest/download/Transcript-Copier.zip)** · [Release notes](CHANGELOG.md)

## Install in Chrome

1. Sign in to GitHub with access to this private repository. Download the ZIP above. If you already have the project folder, skip to step 3.
2. In Windows File Explorer, right-click the ZIP and choose **Extract All**. Pick a folder you can keep, such as `Documents\Transcript-Copier`. On macOS, double-click the ZIP to extract it.
3. Paste `chrome://extensions` into Chrome’s address bar and press **Enter**.
4. Turn on **Developer mode** in the upper right, then click **Load unpacked** in the upper left.
5. Select the **folder containing `manifest.json`** and click **Select Folder**. You should see **YouTube Transcript Copier** in Chrome’s extension list.
6. Click the puzzle piece on Chrome’s toolbar and pin **YouTube Transcript Copier**.

Keep the extracted folder in place. Chrome reads the extension files from it.

## Check that it works

Open [a video with captions](https://www.youtube.com/watch?v=aircAruvnKk). Clicking the extension replaces your clipboard by default, so save anything important first. Click the red transcript icon, wait for **Copied!**, then paste into a blank note. You should see the transcript.

## Update an existing installation

Chrome does not automatically update this unpacked extension. Download and extract the latest ZIP, then copy its contents into the same installation folder, replacing the old extension files. If you use a Git checkout, pull the latest changes instead. Open `chrome://extensions`, click the circular reload arrow on the extension card, then refresh the YouTube tab.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| GitHub shows a 404 | Sign in with an account that has repository access. You can also use **Code → Download ZIP** on the repository page. |
| Chrome cannot find the manifest | Extract the ZIP first. Open any nested folder until you see `manifest.json` next to `popup.html`. Select that folder in **Load unpacked**. |
| No icon appears | Check that the extension is enabled, then open Chrome’s puzzle-piece menu. |
| No transcript appears | Try the example video above. Refresh YouTube and reopen the popup. Videos without captions may have no transcript. |
| Copy failed | Select the preview text and press **Ctrl+C** or **Cmd+C**, or use **Save**. |

See [Chrome’s illustrated installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) for screenshots.

## Copy a transcript

Open a captioned YouTube video and click the extension icon. The suggested shortcut is **Alt+Shift+Y**. If another extension uses it, assign a shortcut at `chrome://extensions/shortcuts`.

Auto-copy is on by default. Opening the popup, changing language or output settings, and reloading captions will replace the clipboard on success. Turn off **Auto-copy** to copy manually. Highlight part of the preview for **Copy Selection**. Save always downloads the whole transcript.

- Use **Ctrl+F** inside the popup to find a phrase, including phrases split across captions. Click a result to seek, or press Enter for the first match. **Quote** copies the caption with a timestamped source link.
- Plain text, paragraphs and timestamped lines save as TXT. Markdown links each caption to the video. Include title & URL adds context to these formats.
- SRT and WebVTT use caption timings. Missing end times are estimated from the next start, capped at four seconds. Check timing before publishing subtitles.
- Language choices depend on YouTube. If a translation fails, the last working transcript stays available. The reload icon fetches fresh captions. When a video has no captions or transcript, this extension does not generate speech recognition.

## Privacy and local development

The extension uses activeTab when invoked. It reads the current YouTube page and can request captions from YouTube. It may briefly toggle captions or open the transcript panel during fallback. No analytics, background listener or third-party transcription service is included.

Chrome local extension storage holds preferences. Session storage holds up to three caption results for the last cached video and tab. Results more than five minutes old are not reused. Cached text may remain in session memory until replaced or the extension or browser restarts.

No build step or dependencies are required. Run `node --test` with Node.js 22 from this directory.

