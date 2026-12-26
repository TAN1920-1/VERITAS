from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, status

from app.core.database import get_database
from app.core.deps import get_current_user, require_roles, user_id_of
from app.core.errors import VeritasError
from app.core.security import create_access_token, hash_password, verify_password
from app.schemas.auth import (
    ActivateAccountRequest,
    AuthResponse,
    ChangePasswordRequest,
    InvitationCreateRequest,
    InvitationResponse,
    LoginRequest,
    MessageResponse,
    ProfileUpdateRequest,
    StudentRegisterRequest,
    UniversityResponse,
    UserResponse,
)
from app.services import auth_service as svc
from app.utils.oid import parse_object_id

router = APIRouter(prefix="/auth", tags=["auth"])


async def _build_auth_response(db, user_doc: Dict[str, Any]) -> AuthResponse:
    user_payload = await svc.serialize_user(db, user_doc)
    token = create_access_token(
        subject=str(user_doc["_id"]),
        role=user_doc.get("role", "student"),
        extra={"email": user_doc.get("email"), "name": user_doc.get("name")},
    )
    return AuthResponse(access_token=token, user=UserResponse(**user_payload))


async def _find_duplicate_email(db, email: str) -> bool:
    return await db[svc.USERS].find_one({"email": email}) is not None


@router.post(
    "/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Public student self-registration",
)
async def register_student(payload: StudentRegisterRequest):
    db = get_database()
    if await _find_duplicate_email(db, payload.email):
        raise VeritasError(
            "An account with this email already exists.",
            status_code=409,
            code="EMAIL_TAKEN",
        )

    now = datetime.now(timezone.utc)
    user_doc = {
        "name": payload.name.strip(),
        "email": payload.email,
        "password_hash": hash_password(payload.password),
        "role": svc.ROLE_STUDENT,
        "status": "active",
        "university_id": None,
        "student_number": (payload.student_number or "").strip() or None,
        "department": None,
        "created_at": now,
        "updated_at": now,
        "activated_at": now,
        "last_login_at": now,
    }
    res = await db[svc.USERS].insert_one(user_doc)
    user_doc["_id"] = res.inserted_id
    return await _build_auth_response(db, user_doc)


@router.post("/login", response_model=AuthResponse, summary="Email/password login")
async def login(payload: LoginRequest):
    db = get_database()
    user = await db[svc.USERS].find_one({"email": payload.email})
    if not user or not verify_password(payload.password, user.get("password_hash", "")):
        raise VeritasError(
            "Invalid email or password.", status_code=401, code="INVALID_CREDENTIALS"
        )
    if user.get("status") != "active":
        raise VeritasError(
            "Your account is not active. Contact your administrator.",
            status_code=403,
            code="ACCOUNT_INACTIVE",
        )
    now = datetime.now(timezone.utc)
    await db[svc.USERS].update_one({"_id": user["_id"]}, {"$set": {"last_login_at": now}})
    user["last_login_at"] = now
    return await _build_auth_response(db, user)


@router.post("/logout", response_model=MessageResponse, summary="Sign out (stateless JWT)")
async def logout(_: Dict[str, Any] = Depends(get_current_user)):
    return MessageResponse(message="Signed out successfully.")


@router.get("/me", response_model=UserResponse, summary="Current authenticated user")
async def me(user: Dict[str, Any] = Depends(get_current_user)):
    db = get_database()
    return UserResponse(**await svc.serialize_user(db, user))


@router.get("/universities", response_model=List[UniversityResponse])
async def list_universities():
    db = get_database()
    out: List[UniversityResponse] = []
    async for doc in db[svc.UNIVERSITIES].find().sort("name", 1):
        out.append(
            UniversityResponse(
                id=str(doc["_id"]), name=doc.get("name", ""), domain=doc.get("domain")
            )
        )
    return out


@router.post(
    "/activate",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Activate a university account with an invitation token",
)
async def activate_account(payload: ActivateAccountRequest):
    db = get_database()
    invitation = await db[svc.INVITATIONS].find_one({"token": payload.activation_token})
    if not invitation:
        raise VeritasError(
            "Invalid activation token. Please request a new university invitation.",
            status_code=404,
            code="INVALID_ACTIVATION_TOKEN",
        )
    if invitation.get("used"):
        raise VeritasError(
            "This activation token has already been used.",
            status_code=409,
            code="ACTIVATION_TOKEN_USED",
        )
    expires_at = invitation.get("expires_at")
    if expires_at is not None and expires_at.replace(tzinfo=timezone.utc) < datetime.now(
        timezone.utc
    ):
        raise VeritasError(
            "This activation token has expired. Please request a new invitation.",
            status_code=410,
            code="ACTIVATION_TOKEN_EXPIRED",
        )

    invited_email = invitation.get("email")
    email = invited_email or payload.email
    if not email:
        raise VeritasError(
            "An email address is required to activate this account.",
            status_code=400,
            code="EMAIL_REQUIRED",
        )
    if invited_email and payload.email and payload.email != invited_email:
        raise VeritasError(
            "This invitation was issued to a different email address.",
            status_code=403,
            code="INVITATION_EMAIL_MISMATCH",
        )
    if await _find_duplicate_email(db, email):
        raise VeritasError(
            "An account with this email already exists.",
            status_code=409,
            code="EMAIL_TAKEN",
        )

    now = datetime.now(timezone.utc)
    user_doc = {
        "name": payload.name.strip(),
        "email": email,
        "password_hash": hash_password(payload.password),
        "role": invitation.get("role", svc.ROLE_FACULTY),
        "status": "active",
        "university_id": invitation.get("university_id"),
        "student_number": None,
        "department": (payload.department or "").strip() or None,
        "created_at": now,
        "updated_at": now,
        "activated_at": now,
        "last_login_at": now,
    }
    res = await db[svc.USERS].insert_one(user_doc)
    user_doc["_id"] = res.inserted_id

    await db[svc.INVITATIONS].update_one(
        {"_id": invitation["_id"]},
        {"$set": {"used": True, "used_by": str(res.inserted_id), "used_at": now}},
    )
    return await _build_auth_response(db, user_doc)


@router.post(
    "/invitations",
    response_model=InvitationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a faculty/admin activation invitation (admin only)",
)
async def create_invitation(
    payload: InvitationCreateRequest,
    _: Dict[str, Any] = Depends(require_roles(svc.ROLE_ADMIN)),
):
    db = get_database()
    university = await db[svc.UNIVERSITIES].find_one(
        {"_id": parse_object_id(payload.university_id, "university_id")}
    )
    if not university:
        raise VeritasError("University not found.", status_code=404, code="UNIVERSITY_NOT_FOUND")

    doc = await svc.create_invitation(
        db,
        university_id=payload.university_id,
        role=payload.role,
        email=payload.email,
    )
    return InvitationResponse(
        token=doc["token"],
        role=doc["role"],
        university_id=doc["university_id"],
        university_name=university.get("name"),
        email=doc["email"],
        expires_at=doc["expires_at"],
        used=doc["used"],
        created_at=doc["created_at"],
    )


@router.get(
    "/invitations",
    response_model=List[InvitationResponse],
    summary="List activation invitations (admin only)",
)
async def list_invitations(_: Dict[str, Any] = Depends(require_roles(svc.ROLE_ADMIN))):
    db = get_database()
    out: List[InvitationResponse] = []
    async for doc in db[svc.INVITATIONS].find().sort("created_at", -1):
        out.append(
            InvitationResponse(
                token=doc["token"],
                role=doc.get("role", "faculty"),
                university_id=doc.get("university_id", ""),
                university_name=await svc.university_name_for(db, doc.get("university_id")),
                email=doc.get("email"),
                expires_at=doc["expires_at"],
                used=doc.get("used", False),
                created_at=doc["created_at"],
            )
        )
    return out


@router.patch("/profile", response_model=UserResponse, summary="Update own profile")
async def update_profile(
    payload: ProfileUpdateRequest, user: Dict[str, Any] = Depends(get_current_user)
):
    db = get_database()
    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if payload.name is not None:
        updates["name"] = payload.name.strip()
    if payload.student_number is not None:
        updates["student_number"] = payload.student_number.strip() or None
    if payload.department is not None:
        updates["department"] = payload.department.strip() or None

    await db[svc.USERS].update_one({"_id": user["_id"]}, {"$set": updates})
    updated = await db[svc.USERS].find_one({"_id": user["_id"]})
    return UserResponse(**await svc.serialize_user(db, updated))


@router.post("/change-password", response_model=MessageResponse)
async def change_password(
    payload: ChangePasswordRequest, user: Dict[str, Any] = Depends(get_current_user)
):
    db = get_database()
    if not verify_password(payload.current_password, user.get("password_hash", "")):
        raise VeritasError(
            "Current password is incorrect.", status_code=400, code="INVALID_CURRENT_PASSWORD"
        )
    await db[svc.USERS].update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "password_hash": hash_password(payload.new_password),
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    return MessageResponse(message="Password updated successfully.")
