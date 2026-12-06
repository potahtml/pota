import { isString, noop, resolvedIgnoreError } from '../lib/std.js'

/**
 * Converts kebab-case strings into camelCase.
 *
 * @param {string} s
 * @url https://pota.quack.uy/use/string/dashesToCamelCase
 */
export const dashesToCamelCase = s =>
	s.replace(/-([a-z0-9])/g, g => g[1].toUpperCase())

/**
 * Capitalizes the first letter while leaving the rest untouched.
 *
 * @param {string} string
 * @url https://pota.quack.uy/use/string/capitalizeFirstLetter
 */
export const capitalizeFirstLetter = string =>
	string.charAt(0).toUpperCase() + string.slice(1)

/**
 * Copies a string to the clipboard, ignoring errors.
 *
 * @param {string} s
 * @returns {Promise<void>}
 * @url https://pota.quack.uy/use/string/copyToClipboard
 */
export const copyToClipboard = s =>
	resolvedIgnoreError(navigator.clipboard.writeText(s), noop)

/**
 * Creates a hex digest for the provided value using WebCrypto.
 *
 * @param {string} value
 * @param {string} [algo='SHA-256'] Default is `'SHA-256'`
 * @returns {Promise<string>}
 * @url https://pota.quack.uy/use/string/hash
 */
export async function hash(value, algo = 'SHA-256') {
	const msgUint8 = new TextEncoder().encode(value)
	const hashBuffer = await crypto.subtle.digest(algo, msgUint8)
	const hashArray = Array.from(new Uint8Array(hashBuffer))
	return hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Converts slugs to human-friendly labels.
 *
 * @param {string} string
 * @url https://pota.quack.uy/use/string/label
 */
export const label = string =>
	string.replace(/[-_]/g, ' ').replace(/\s+/g, ' ')

/**
 * Truncates strings to 40 chars adding an ellipsis when necessary.
 *
 * @param {string} [string=''] Default is `''`
 * @url https://pota.quack.uy/use/string/short
 */
export const short = (string = '') =>
	string.length > 40 ? string.slice(0, 40) + '…' : string

/**
 * Ensures any value becomes a string (defaults to empty string).
 *
 * @param {unknown} s
 * @url https://pota.quack.uy/use/string/ensureString
 */
export const ensureString = s => String(s || '')

/**
 * Trims a value and optionally enforces a maximum length.
 *
 * @param {string} s
 * @param {number} [length=0] Default is `0`
 * @url https://pota.quack.uy/use/string/toString
 */
export const toString = (s, length = 0) =>
	length
		? ensureString(s).trim().slice(0, length).trim()
		: ensureString(s).trim()

/**
 * Validates an email string; returns normalized value or false.
 *
 * @param {string} s
 * @returns {string | false}
 * @url https://pota.quack.uy/use/string/validateEmail
 */
export function validateEmail(s) {
	// a@a.uy
	s = toString(s).toLowerCase()
	if (!s || s.length < 6 || !/^[^@]+@[^@]+\.[^@]+$/.test(s)) {
		return false
	}
	return s
}

// removes decimal from number, converts NaN to 0
/**
 * Drops fractional portion from numbers and coerces NaN to 0.
 *
 * @param {number} num
 * @returns {number}
 * @url https://pota.quack.uy/use/string/wholeNumber
 */
export const wholeNumber = num => +num | 0

/**
 * Checks if a string contains emoji characters.
 *
 * @param {string} value
 * @returns {boolean}
 * @url https://pota.quack.uy/use/string/isEmoji
 */
// Extended_Pictographic takes those shown as text unless a variation selector follows, as ❤ and ©
export const isEmoji = value =>
	/\p{RGI_Emoji}|\p{Extended_Pictographic}/v.test(value)

/**
 * Compares two values, producing human-readable diffs for multiline
 * strings.
 *
 * @param {unknown} a
 * @param {unknown} b
 * @returns {[unknown, unknown]}
 * @url https://pota.quack.uy/use/string/diff
 */
export function diff(a, b) {
	if (
		isString(a) &&
		isString(b) &&
		a.includes('\n') &&
		b.includes('\n')
	) {
		const aa = a.split('\n')
		const bb = b.split('\n')
		const length = Math.max(aa.length, bb.length)
		for (let i = 0, done = false; i < length; i++) {
			let char = '  '
			if (!done && aa[i] !== bb[i]) {
				done = true
				char = '->'
			}
			const la = toString(aa[i])
			const lb = toString(bb[i])
			aa[i] = char + la
			bb[i] = char + lb
		}
		return [aa.join('\n'), bb.join('\n')]
	}
	return [a, b]
}
