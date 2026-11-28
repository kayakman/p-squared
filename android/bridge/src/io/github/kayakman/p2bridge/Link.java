package io.github.kayakman.p2bridge;

import java.io.IOException;

/** A connection to the pedal that carries raw AA 55 … packets both ways. */
interface Link {
    interface Sink {
        void onData(byte[] data);
        void onClosed(String reason);
    }

    /** Blocks until the pedal is connected, or throws with a message for the user. */
    void open(Sink sink) throws Exception;

    void write(byte[] packet) throws IOException;

    void close();

    String name();
}
