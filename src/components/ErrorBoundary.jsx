import { Component } from "react";

// Mencegah layar kosong: error ditampilkan beserta tombol muat ulang.
export default class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h2>Halaman gagal dimuat</h2>
        <p>{String(this.state.error.message || this.state.error)}</p>
        <button onClick={() => location.reload()}>Muat ulang</button>
      </div>
    );
  }
}
