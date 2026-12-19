import { useEffect, useRef, useState } from 'react';

/**
 * Hold the previous value until intervalMs has passed, then publish the latest.
 * intervalMs <= 0 returns every change immediately (iOS path).
 */
export default function useCoalescedValue(value, intervalMs) {
    const [held, setHeld] = useState(value);
    const valueRef = useRef(value);
    const heldAtRef = useRef(Date.now());
    const timerRef = useRef(null);
    valueRef.current = value;

    useEffect(() => {
        if (!intervalMs || intervalMs <= 0) return undefined;
        const publish = () => {
            timerRef.current = null;
            heldAtRef.current = Date.now();
            setHeld(valueRef.current);
        };
        const elapsed = Date.now() - heldAtRef.current;
        if (elapsed >= intervalMs) {
            publish();
            return undefined;
        }
        if (timerRef.current) return undefined;
        timerRef.current = setTimeout(publish, intervalMs - elapsed);
        return undefined;
    }, [value, intervalMs]);

    useEffect(() => () => {
        if (timerRef.current) clearTimeout(timerRef.current);
    }, []);

    if (!intervalMs || intervalMs <= 0) return value;
    return held;
}
