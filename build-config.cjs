// Config for `companion-module-build` (@companion-module/tools).
// @julusian/midi is a native addon (RtMidi), so its prebuilt binaries must be shipped
// with the packaged module instead of being bundled as JavaScript.
module.exports = {
	prebuilds: ['@julusian/midi'],
}
