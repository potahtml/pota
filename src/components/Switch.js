import { makeCallback, memo, resolve } from '../lib/reactive.js'
import {
	getValue,
	identity,
	isArray,
	isNullUndefined,
	isObject,
} from '../lib/std.js'

/**
 * Renders the first child that matches the given `when` condition, or
 * a fallback in case of no match
 *
 * @type {FlowComponent<{ fallback?: JSX.Element }>}
 * @url https://pota.quack.uy/components/Switch
 */
export const Switch = props => {
	const matches = resolve(() =>
		isArray(props.children) ? props.children : [props.children],
	)

	const fallback = isNullUndefined(props.fallback)
		? memo(() => {
				const r = matches().find(
					match => !isObject(match) || !('when' in match),
				)
				return isObject(r)
					? /** @type {{ children?: JSX.Element }} */ (r).children
					: r
			})
		: memo(() => resolve(props.fallback))

	const match = memo(() =>
		matches().find(
			match =>
				isObject(match) &&
				!!getValue(
					/** @type {{ when?: When<unknown> }} */ (match).when,
				),
		),
	)

	const value = memo(() => match() && getValue(match().when))

	const callback = memo(
		() => match() && makeCallback(match().children),
	)
	return memo(() => (match() ? callback()(value) : fallback))
}

/**
 * Renders the content if the `when` condition is true. Without a
 * `when` prop, acts as the internal fallback branch for `Switch`.
 *
 * @type {{
 * 	<T>(props: {
 * 		when: When<T>
 * 		children: Children<
 * 			(value: SignalAccessor<Matched<Accessed<T>>>) => JSX.Element
 * 		>
 * 	}): JSX.Element
 * 	<T>(props: {
 * 		when: When<T>
 * 		children?: JSX.Element
 * 	}): JSX.Element
 * 	(props: { children?: JSX.Element }): JSX.Element
 * }}
 * @url https://pota.quack.uy/components/Match
 */
export const Match = identity
