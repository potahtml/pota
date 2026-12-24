import { Component } from '../core/renderer.js'

/**
 * Creates components dynamically
 *
 * @template {JSX.ElementType} T
 * @param {Dynamic<T>} props
 * @returns {JSX.Element}
 * @url https://pota.quack.uy/components/Dynamic
 */
export function Dynamic(props) {
	/** @type {JSX.ElementType | string} */
	const component = props.component

	// `component` needs to be deleted else it will end in the tag as an attribute
	return Component(component, { ...props, component: undefined })
}
