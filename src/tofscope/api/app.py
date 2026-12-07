import asyncio
import json
import os
from contextlib import ExitStack, asynccontextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.staticfiles import StaticFiles

from tofscope import __version__
from tofscope.api.auth import Auth
from tofscope.api.schemas import (
    Bootstrap,
    CandidateInput,
    CreateSaveFolder,
    FolderLocations,
    GridProjectionInput,
    MeasureIsotopes,
    OpenAcquisition,
    PrepareAcquisition,
    ReplaceAcquisition,
    SaveCopy,
    SessionInfo,
    SubmitJob,
)
from tofscope.application.analyses import AnalysisService, CapacityError, Conflict
from tofscope.application.cache import ArrayCache
from tofscope.application.commands import CommandEnvelope
from tofscope.application.explore import ExploreService
from tofscope.application.identification_models import (
    CandidateResult,
    MeasurementResult,
)
from tofscope.application.jobs import IntegrationSpec, JobService, JobSnapshot
from tofscope.application.lifecycle import LifecycleService, ViewLease
from tofscope.application.models import AnalysisSnapshot
from tofscope.application.resources import ResourceBudget
from tofscope.application.saves import SaveService
from tofscope.application.signals import image_signal
from tofscope.presentation.data import ExploreData
from tofscope.presentation.explore import ExplorePresenter
from tofscope.presentation.exports import ExportService
from tofscope.presentation.grid import GridProjections, projections
from tofscope.storage.acquisitions import (
    AcquisitionRepository,
    DatasetBusy,
    SourceChanged,
)
from tofscope.storage.file_browser import list_data_files
from tofscope.storage.raw_preparation import PreparationPreview
from tofscope.storage.safe_open import open_saved_file
from tofscope.storage.saved_files import SavedFile
from tofscope.version import display_version


@dataclass
class Services:
    repository: AcquisitionRepository
    analyses: AnalysisService
    explore: ExploreService
    cache: ArrayCache
    jobs: JobService
    lifecycle: LifecycleService
    presenter: object = None
    exports: object = None
    saves: object = None
    preparations: object = None
    identification: object = None
    volumes: object = None
    spectra: object = None


def build_services(settings):
    budget = ResourceBudget(settings)
    repo = AcquisitionRepository(settings, budget=budget)
    ws = AnalysisService(repo, settings)
    explore = ExploreService(ws, repo)
    cache = ArrayCache(repo, budget)

    def prepare(snapshot):
        with cache.load(
            snapshot.owner, snapshot.id, snapshot.dataset, image_signal(snapshot).recipe, materialization_id=image_signal(snapshot).materialization_id
        ):
            pass

    ws.prepare = prepare
    jobs = JobService(ws, explore, cache, settings)
    life = LifecycleService(ws, jobs, settings)
    presenter = ExplorePresenter(ws, repo, cache, settings)
    services = Services(
        repo, ws, explore, cache, jobs, life, presenter, ExportService(presenter), SaveService(ws, jobs, cache, repo, settings)
    )
    from tofscope.application.preparations import PreparationService
    services.preparations = PreparationService(repo, jobs, services.saves.files)
    from tofscope.application.identification import IdentificationService
    services.identification = IdentificationService(ws, explore, cache, jobs)
    from tofscope.application.spectra import SpectrumService
    services.spectra = SpectrumService(ws, explore, cache, jobs)
    from tofscope.presentation.volumes import VolumePresenter
    services.volumes = VolumePresenter(ws, repo, cache, settings)
    return services


class ManagedResponse(Response):
    def __init__(self, *args, reservation, **kwargs):
        self.reservation = reservation
        super().__init__(*args, **kwargs)

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.reservation.release()


def create_app(settings, services=None, bootstrap_secret=None):
    @asynccontextmanager
    async def lifespan(app):
        import anyio.to_thread

        anyio.to_thread.current_default_thread_limiter().total_tokens = 8
        app.state.services = services or build_services(settings)

        async def sweep():
            while True:
                await asyncio.sleep(5)
                await anyio.to_thread.run_sync(app.state.services.lifecycle.sweep)

        task = asyncio.create_task(sweep())
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            app.state.services.analyses.close_all()
            app.state.services.jobs.shutdown()
            app.state.services.cache.clear()

    app = FastAPI(
        title="ToFScope Explore",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/v1/openapi.json",
    )
    app.state.auth = Auth(settings, bootstrap_secret)

    def svc(request: Request):
        return request.app.state.services

    def owner(request: Request):
        return app.state.auth.owner(request)

    @app.middleware("http")
    async def request_guard(request, call_next):
        if request.method not in ("GET", "HEAD"):
            if int(request.headers.get("content-length", "0")) > 1024 * 1024:
                return JSONResponse(
                    {"code": "request_too_large", "message": "Request exceeds 1 MiB."},
                    413,
                )
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > 1024 * 1024:
                    return JSONResponse(
                        {
                            "code": "request_too_large",
                            "message": "Request exceeds 1 MiB.",
                        },
                        413,
                    )
            request._body = bytes(body)
        result = await call_next(request)
        result.headers["X-Content-Type-Options"] = "nosniff"
        result.headers["Referrer-Policy"] = "no-referrer"
        result.headers["Cache-Control"] = "no-store"
        result.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'"
        )
        return result

    async def error(request, exc):
        status = 422
        code = "invalid_input"
        message = "Invalid request; check the values and acquisition layout."
        revision = None
        if isinstance(exc, (KeyError, PermissionError)):
            status = 404
            code = "not_found"
            message = "Resource unavailable."
        elif isinstance(exc, CapacityError):
            status = 429
            code = "capacity"
            message = str(exc)
        elif isinstance(exc, Conflict):
            status = 409
            code = "revision_conflict"
            message = str(exc)
            revision = exc.revision
        elif isinstance(exc, SourceChanged):
            status = 409
            code = "source_changed"
            message = str(exc)
        elif isinstance(exc, DatasetBusy):
            status = 409
            code = "dataset_busy"
            message = str(exc)
        elif isinstance(exc, StarletteHTTPException):
            status = exc.status_code
            code = {401: "unauthorized", 403: "forbidden", 404: "not_found"}.get(
                status, "http_error"
            )
            message = str(exc.detail)
        return JSONResponse(
            {
                "code": code,
                "message": message,
                "request_id": request.headers.get("x-request-id"),
                "current_revision": revision,
            },
            status_code=status,
        )

    for kind in (
        ValueError,
        KeyError,
        PermissionError,
        RequestValidationError,
        StarletteHTTPException,
    ):
        app.add_exception_handler(kind, error)

    version_label = display_version()

    @app.get("/healthz")
    async def health():
        return {
            "status": "ok",
            "version": __version__,
            "display_version": version_label,
            "scope": "Explore-only",
            "writes": False,
            "original_writes": False,
            "save_copies": True,
        }

    @app.get("/readyz")
    async def ready():
        if not (
            Path(__file__).resolve().parents[1] / "static" / "manifest.json"
        ).is_file():
            raise HTTPException(503, "Frontend assets are unavailable.")
        return {"ready": True, "version": __version__}

    image_cache = {
        "image_cache_bytes": settings.image_cache_bytes,
    }

    @app.post("/api/v1/auth/bootstrap", response_model=SessionInfo)
    def bootstrap(body: Bootstrap, request: Request, response: Response):
        return {**app.state.auth.exchange(request, body.secret, response), **image_cache}

    @app.get("/api/v1/auth/session", response_model=SessionInfo)
    def session(request: Request, o=Depends(owner)):
        entry = app.state.auth.sessions.get(request.cookies.get("tofscope_session", ""))
        return {"owner": o, "csrf": entry[1] if entry else "", **image_cache}

    @app.get('/api/v1/locations', response_model=FolderLocations)
    def folder_locations(o=Depends(owner), s=Depends(svc)):
        return FolderLocations(acquisitions=str(settings.data_root),
                               saved_copies=str(settings.output_root),
                               save_destination=str(s.saves.files.owner_path(o)),
                               can_save_to_acquisitions=settings.mode == 'local' and o == 'local')

    @app.get('/api/v1/save-folders')
    def save_folders(directory: str = '', location: Literal['acquisition', 'saved'] = 'saved',
                     query: str = '', offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100),
                     o=Depends(owner), s=Depends(svc)):
        try:
            return s.saves.files.browse(o, directory, location, query=query, offset=offset, limit=limit, folders_only=True)
        except FileNotFoundError:
            raise HTTPException(404, 'Save folder is unavailable.') from None

    @app.post('/api/v1/save-folders', status_code=201)
    def create_save_folder(body: CreateSaveFolder, o=Depends(owner), s=Depends(svc)):
        try:
            return s.saves.files.create_directory(o, body.directory, body.location, body.name)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        except FileNotFoundError:
            raise HTTPException(404, 'Save folder is unavailable.') from None

    @app.post('/api/v1/acquisitions/inspect', response_model=PreparationPreview)
    def inspect_acquisition(body: OpenAcquisition, o=Depends(owner), s=Depends(svc)):
        try:
            return s.preparations.inspect(o, body.relative_path, body.location)
        except OSError:
            raise HTTPException(422, 'Cannot read acquisition. Check the file and drive; try a local copy if it is on a network drive.') from None

    @app.post('/api/v1/acquisitions/prepare', response_model=JobSnapshot, status_code=202)
    def prepare_acquisition(body: PrepareAcquisition, o=Depends(owner), s=Depends(svc)):
        try:
            return s.preparations.submit(o, body.relative_path, body.location, body.generation, body.filename, accept_assumptions=body.accept_assumptions)
        except FileExistsError:
            raise HTTPException(409, 'Output already exists; choose a new name.') from None

    @app.get('/api/v1/analyses', response_model=list[AnalysisSnapshot])
    def open_files(o=Depends(owner), s=Depends(svc)):
        return s.analyses.list(o)

    @app.post('/api/v1/analyses', response_model=AnalysisSnapshot)
    def open_analysis(body: OpenAcquisition, o=Depends(owner), s=Depends(svc)):
        return s.analyses.create_analysis(o, s.repository.open(o, body.relative_path, body.location))

    @app.get("/api/v1/analyses/{aid}", response_model=AnalysisSnapshot)
    def analysis(aid: str, o=Depends(owner), s=Depends(svc)):
        return s.analyses.get(o, aid)

    @app.delete("/api/v1/analyses/{aid}", status_code=204)
    def close(aid: str, expected_revision: int = Query(ge=0), o=Depends(owner), s=Depends(svc)):
        s.analyses.close(o, aid, expected_revision)

    @app.post("/api/v1/analyses/{aid}/replace", response_model=AnalysisSnapshot)
    def replace_analysis(
        aid: str, body: ReplaceAcquisition, o=Depends(owner), s=Depends(svc)
    ):
        s.analyses.get(o, aid)
        e = s.analyses.entry(o, aid)
        fingerprint = body.model_dump_json()
        with e.lock:
            previous = s.explore.validate_envelope(
                e, body, fingerprint, check_source=False
            )
            if previous is not None:
                return previous
            result = s.analyses.replace(
                o, aid, s.repository.open(o, body.relative_path, body.location), body.expected_revision
            )
            s.explore.receipt(e, body.request_id, fingerprint, result)
            return result

    @app.post("/api/v1/analyses/{aid}/commands", response_model=AnalysisSnapshot)
    def command(aid: str, body: CommandEnvelope, o=Depends(owner), s=Depends(svc)):
        return s.explore.apply(o, aid, body)

    def bounded_json(value):
        chunks = bytearray()
        encoder = json.JSONEncoder(allow_nan=False, separators=(",", ":"))
        for part in encoder.iterencode(asdict(value) if value is not None else None):
            encoded = part.encode()
            if len(chunks) + len(encoded) > settings.response_bytes:
                raise CapacityError(
                    "Response exceeds configured limit; narrow the selected signals or tolerance."
                )
            chunks.extend(encoded)
        return bytes(chunks)

    def managed_json(o, aid, services, prepare):
        services.analyses.get(o, aid)
        reservation = services.cache.budget.reserve(o, aid, settings.response_bytes)
        try:
            return ManagedResponse(
                bounded_json(prepare()),
                media_type="application/json",
                reservation=reservation,
            )
        except BaseException:
            reservation.release()
            raise

    @app.post("/api/v1/analyses/{aid}/grid/projections", response_model=GridProjections)
    def grid_projections(aid: str, body: GridProjectionInput, o=Depends(owner), s=Depends(svc)):
        with projections(s, o, aid, body) as value:
            content = bounded_json(value)
            reservation = s.cache.budget.reserve(o, aid, len(content))
            try:
                return ManagedResponse(
                    content, media_type="application/json", reservation=reservation
                )
            except BaseException:
                reservation.release()
                raise

    @app.post('/api/v1/analyses/{aid}/candidates', response_model=CandidateResult)
    def candidates(aid: str, body: CandidateInput, o=Depends(owner), s=Depends(svc)):
        return managed_json(o, aid, s, lambda: s.identification.candidates(o, aid, body.mz, body.tolerance, body.unit, body.charges))

    @app.post('/api/v1/analyses/{aid}/measurements', response_model=JobSnapshot, status_code=202)
    def measure_isotopes(aid: str, body: MeasureIsotopes, o=Depends(owner), s=Depends(svc)):
        return s.identification.measure(o, aid, body, body.signal_ids)

    from tofscope.api.schemas import RevisionEnvelope
    from tofscope.application.spectra import SpectrumResult

    @app.post('/api/v1/analyses/{aid}/spectrum', response_model=JobSnapshot, status_code=202)
    def submit_spectrum(aid: str, body: RevisionEnvelope, o: Annotated[str, Depends(owner)], s: Annotated[Services, Depends(svc)]):
        return s.spectra.submit(o, aid, body)

    @app.get('/api/v1/analyses/{aid}/spectrum', response_model=SpectrumResult | None)
    def spectrum_result(aid: str, o: Annotated[str, Depends(owner)], s: Annotated[Services, Depends(svc)]):
        entry = s.analyses.entry(o, aid)
        with entry.lock:
            bins = 0 if entry.spectrum is None else entry.spectrum[-1].size
            # Conversion to Python floats and dataclass copying both need scratch.
            with s.cache.budget.reserve(o, aid, int(bins * 96 + 4096)):
                return managed_json(o, aid, s, lambda: s.spectra.result(o, aid))

    @app.get('/api/v1/analyses/{aid}/measurements', response_model=MeasurementResult | None)
    def isotope_results(aid: str, o=Depends(owner), s=Depends(svc)):
        return managed_json(o, aid, s, lambda: s.identification.result(o, aid))

    @app.get('/api/v1/analyses/{aid}/isotopes.csv')
    def isotope_export(aid: str, o=Depends(owner), s=Depends(svc)):
        from tofscope.presentation.isotopes import isotope_csv
        e = s.analyses.entry(o, aid)
        reservation = s.cache.budget.reserve(o, aid, settings.response_bytes)
        try:
            with e.lock:
                s.repository.assert_current(o, e.snapshot.dataset)
                content = isotope_csv(e.snapshot)
            if len(content) > settings.response_bytes:
                raise ValueError('Export exceeds configured response limit.')
            return ManagedResponse(content, media_type='text/csv', reservation=reservation,
                headers={'Content-Disposition': 'attachment; filename="tofscope-isotopes.csv"'})
        except BaseException:
            reservation.release()
            raise

    @app.post(
        "/api/v1/analyses/{aid}/jobs", response_model=JobSnapshot, status_code=202
    )
    def job(aid: str, body: SubmitJob, o=Depends(owner), s=Depends(svc)):
        return s.jobs.submit(
            o,
            aid,
            body,
            IntegrationSpec(
                tuple(body.spec.intervals), tuple(body.spec.frames), body.spec.name,
                body.spec.signal_id, body.spec.expected_recipe_version, body.spec.candidate_id, body.spec.measured_mz
            ),
        )

    @app.post('/api/v1/analyses/{aid}/saves', response_model=JobSnapshot, status_code=202)
    def save_copy(aid: str, body: SaveCopy, o=Depends(owner), s=Depends(svc)):
        return s.saves.submit(o, aid, body, body.filename)

    @app.get('/api/v1/saved-files', response_model=list[SavedFile])
    def saved_files(o=Depends(owner), s=Depends(svc)):
        return s.saves.files.list(o)

    @app.get('/api/v1/saved-files/{fid}/download')
    def download_saved(fid: str, o=Depends(owner), s=Depends(svc)):
        try:
            path = s.saves.files.path(o, fid)
        except FileNotFoundError:
            raise KeyError('Saved file unavailable.') from None
        expected = path.stat()
        reservation = s.cache.budget.reserve(o, 'download:' + fid, 128 * 1024)
        stream = None
        try:
            stream = open_saved_file(path)
            actual = os.fstat(stream.fileno())
            if (expected.st_dev, expected.st_ino, expected.st_size, expected.st_mtime_ns) != (actual.st_dev, actual.st_ino, actual.st_size, actual.st_mtime_ns):
                raise SourceChanged('Saved file changed before download.')
            def chunks():
                while chunk := stream.read(64 * 1024):
                    yield chunk
            class DownloadResponse(StreamingResponse):
                async def __call__(self, scope, receive, send):
                    try:
                        await super().__call__(scope, receive, send)
                    finally:
                        stream.close()
                        reservation.release()
            return DownloadResponse(chunks(), media_type='application/x-hdf5', headers={
                'Content-Length': str(actual.st_size),
                'Content-Disposition': "attachment; filename*=UTF-8''" + quote(path.name),
            })
        except BaseException:
            if stream:
                stream.close()
            reservation.release()
            raise

    @app.get("/api/v1/jobs/{jid}", response_model=JobSnapshot)
    def job_status(jid: str, o=Depends(owner), s=Depends(svc)):
        return s.jobs.get(o, jid)

    @app.post("/api/v1/jobs/{jid}/cancel", response_model=JobSnapshot)
    def cancel(jid: str, o=Depends(owner), s=Depends(svc)):
        return s.jobs.cancel(o, jid)

    @app.post("/api/v1/analyses/{aid}/views", response_model=ViewLease)
    def attach(aid: str, o=Depends(owner), s=Depends(svc)):
        return s.lifecycle.attach(o, aid)

    @app.post("/api/v1/views/{vid}/heartbeat", response_model=ViewLease)
    def heartbeat(vid: str, o=Depends(owner), s=Depends(svc)):
        return s.lifecycle.heartbeat(o, vid)

    @app.delete("/api/v1/views/{vid}", status_code=204)
    def detach(vid: str, o=Depends(owner), s=Depends(svc)):
        s.lifecycle.detach(o, vid)

    @app.get("/api/v1/files")
    def files(
        directory: str = "",
        location: Literal["acquisition", "saved"] = "acquisition",
        query: str = "",
        folders: bool = False,
        offset: int = Query(0, ge=0),
        limit: int = Query(100, ge=1, le=100),
        o=Depends(owner),
        s=Depends(svc),
    ):
        if location == 'saved':
            if folders or directory:
                try:
                    return s.saves.files.browse(o, directory, query=query, offset=offset, limit=limit)
                except FileNotFoundError:
                    raise HTTPException(404, 'Save folder is unavailable.') from None
            values = [f for f in s.saves.files.list(o) if query.lower() in f.name.lower()]
            entries = [{"name": f.name, "path": f.id, "kind": 'file', "size": f.size} for f in values[offset:offset + limit]]
            return {"path": '', "entries": entries, "total": len(values), "next_offset": offset + limit if offset + limit < len(values) else None}
        return list_data_files(
            settings, directory, query=query, offset=offset, limit=limit
        )

    from tofscope.presentation.volumes import VolumeData

    @app.get('/api/v1/analyses/{aid}/volumes', response_model=VolumeData)
    def volumes(aid: str, o=Depends(owner), s=Depends(svc)):
        s.analyses.get(o, aid)
        reservation = s.cache.budget.reserve(o, aid, settings.response_bytes)
        try:
            with ExitStack() as preparation:
                snapshot = s.volumes.snapshot(o, aid, preparation=preparation)
                content = json.dumps(snapshot.to_dict(), allow_nan=False, separators=(',', ':')).encode()
            return ManagedResponse(content, media_type='application/json', reservation=reservation)
        except BaseException:
            reservation.release()
            raise

    @app.get("/api/v1/analyses/{aid}/data", response_model=ExploreData)
    def data(
        aid: str,
        panels: str = "ion,front,spectrum,profile",
        coordinates: Literal["frame"] | None = None,
        o=Depends(owner),
        s=Depends(svc),
    ):
        s.analyses.get(o, aid)
        reservation = s.cache.budget.reserve(o, aid, settings.response_bytes)
        try:
            snapshot = s.presenter.snapshot(o, aid, set(panels.split(",")), coordinates=coordinates)
            content = json.dumps(
                snapshot.to_dict(), allow_nan=False, separators=(",", ":")
            ).encode()
            return ManagedResponse(
                content,
                media_type="application/json",
                reservation=reservation,
            )
        except BaseException:
            reservation.release()
            raise

    @app.get("/api/v1/analyses/{aid}/exports/{format}")
    def export(
        aid: str, format: Literal["csv", "json"], o=Depends(owner), s=Depends(svc)
    ):
        s.analyses.get(o, aid)
        reservation = s.cache.budget.reserve(o, aid, settings.response_bytes)
        try:
            d = s.exports.render(o, aid, format)
            return ManagedResponse(
                d.content,
                media_type=d.media_type,
                headers={"Content-Disposition": f'attachment; filename="{d.filename}"'},
                reservation=reservation,
            )
        except BaseException:
            reservation.release()
            raise

    @app.get("/api/v1/{unknown:path}", include_in_schema=False)
    def unknown_api(unknown: str):
        raise HTTPException(404, "API route unavailable.")

    static = Path(__file__).resolve().parents[1] / "static"
    if (static / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=static / "assets"), name="assets")

    @app.get("/", include_in_schema=False)
    def index():
        if not (static / "index.html").exists():
            raise HTTPException(503, "Build frontend assets first.")
        return FileResponse(static / "index.html")

    return app
