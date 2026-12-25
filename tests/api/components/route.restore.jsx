/** @jsxImportSource pota */
// Going back or forward returns to where the page was scrolled, and a
// new navigation scrolls as usual.

import { body, macrotask, sleep, test } from '#test'

import { render, signal } from 'pota'
import { load, Route } from 'pota/components'
import { navigate, navigateSync } from 'pota/use/location'

// disable view transitions in tests to avoid AbortError
document.startViewTransition = undefined

/** @param {{ height: number, id?: string }} props */
const Tall = props => (
	<div id={props.id} style={{ height: props.height + 'px' }} />
)

// tabs behind others get few frames, so wait for one only when needed
const frame = () =>
	new Promise(resolve => requestAnimationFrame(resolve))

const scrollTo = top => {
	window.scrollTo(0, top)
	// the browser sends it with the next frame
	window.dispatchEvent(new Event('scroll'))
}

const go = async href => {
	await navigate(href)
	await macrotask()
}

const traverse = async delta => {
	const { promise, resolve } = Promise.withResolvers()
	addEventListener('popstate', resolve, { once: true })
	history.go(delta)
	await promise
	await macrotask()
}
const back = () => traverse(-1)

let count = 0
/** Paths of its own for each test, as the history is shared. */
const paths = () => {
	count++
	return [`/restore-${count}-a`, `/restore-${count}-b`]
}

await test('Route - going back and forward returns to the position', async expect => {
	const [a, b] = paths()
	const dispose = render(
		<>
			<Route path={a + '$'}>
				<Tall height={5000} />
			</Route>
			<Route path={b + '$'}>
				<Tall height={6000} />
			</Route>
		</>,
	)

	await go(a)
	scrollTo(900)
	await go(b)
	expect(window.scrollY).toBe(0)
	scrollTo(400)

	await back()
	expect(window.scrollY).toBe(900)

	await traverse(1)
	expect(window.scrollY).toBe(400)

	dispose()
})

await test('Route - a new navigation to a url visited before goes to the top', async expect => {
	const [a, b] = paths()
	const dispose = render(
		<Route path="/">
			<Tall height={5000} />
			<Route path={a.slice(1) + '$'}>a</Route>
			<Route path={b.slice(1) + '$'}>b</Route>
		</Route>,
	)

	await go(a)
	scrollTo(900)
	await go(b)
	await go(a)
	expect(window.scrollY).toBe(0)

	dispose()
})

await test('Route - going back waits for content that is still loading', async expect => {
	const [a, b] = paths()
	const height = signal(5000)
	const dispose = render(
		<>
			<Route path={a + '$'}>
				<div style={{ height: () => height.read() + 'px' }} />
			</Route>
			<Route path={b + '$'}>b</Route>
		</>,
	)

	await go(a)
	scrollTo(900)
	await go(b)
	height.write(10)

	await back()
	expect(window.scrollY).toBe(0)

	height.write(5000)
	await frame()
	expect(window.scrollY).toBe(900)

	dispose()
})

await test('Route - user input stops holding the position', async expect => {
	const [a, b] = paths()
	const height = signal(5000)
	const dispose = render(
		<>
			<Route path={a + '$'}>
				<div style={{ height: () => height.read() + 'px' }} />
			</Route>
			<Route path={b + '$'}>b</Route>
		</>,
	)

	await go(a)
	scrollTo(900)
	await go(b)
	await back()
	expect(window.scrollY).toBe(900)

	window.dispatchEvent(new WheelEvent('wheel'))
	scrollTo(300)
	height.write(7000)
	await frame()
	expect(window.scrollY).toBe(300)

	// and the position chosen by the user is the one remembered
	await go(b)
	await back()
	expect(window.scrollY).toBe(300)

	dispose()
})

await test('Route - the position wins over the hash and `scroll` when going back', async expect => {
	const [a, b] = paths()
	const dispose = render(
		<>
			<Route path={a} scroll="#restore-selector">
				<Tall height={1000} />
				<Tall height={1000} id="restore-selector" />
				<Tall height={4000} id="restore-hash" />
			</Route>
			<Route path={b + '$'}>b</Route>
		</>,
	)

	await go(a + '#restore-hash')
	expect(window.scrollY >= 2000).toBe(true)
	scrollTo(500)
	await go(b)
	await back()
	expect(window.scrollY).toBe(500)

	dispose()
})

await test('load - a component loaded after going back keeps the position', async expect => {
	const [a, b] = paths()
	const Lazy = load(async () => {
		await sleep(100)
		return { default: () => <Tall height={5000} /> }
	})
	const dispose = render(
		<>
			<Route path={a + '$'}>
				<Lazy />
			</Route>
			<Route path={b + '$'}>b</Route>
		</>,
	)

	await go(a)
	await sleep(150)
	scrollTo(900)
	await go(b)
	expect(body()).toBe('b')
	await back()
	await sleep(150)
	await frame()
	expect(window.scrollY).toBe(900)

	dispose()
	navigateSync('/', { replace: true })
})
